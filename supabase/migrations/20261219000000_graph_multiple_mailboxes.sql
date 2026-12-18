-- Remplace le prototype de synchronisation unique par un état propre à chaque boîte.
-- Les migrations précédentes doivent être appliquées avant celle-ci.
create table public.graph_mailbox_state (
  mailbox text primary key references public.monitored_aliases(address),
  next_url text,
  lease_token uuid,
  lease_until timestamptz,
  updated_at timestamptz not null default now()
);
insert into public.graph_mailbox_state(mailbox) select address from public.monitored_aliases;

create table public.graph_mailbox_conversations (
  mailbox text not null references public.graph_mailbox_state(mailbox),
  conversation_id text not null,
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  primary key (mailbox, conversation_id, ticket_id)
);
create table public.graph_mailbox_imports (
  mailbox text not null references public.graph_mailbox_state(mailbox),
  graph_id text not null,
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  imported_at timestamptz not null default now(),
  primary key (mailbox, graph_id)
);
create table public.graph_mailbox_review (
  mailbox text not null references public.graph_mailbox_state(mailbox),
  graph_id text not null,
  reason text not null,
  created_at timestamptz not null default now(),
  primary key (mailbox, graph_id)
);
alter table public.graph_mailbox_state enable row level security;
alter table public.graph_mailbox_conversations enable row level security;
alter table public.graph_mailbox_imports enable row level security;
alter table public.graph_mailbox_review enable row level security;
revoke all on public.graph_mailbox_state, public.graph_mailbox_conversations, public.graph_mailbox_imports, public.graph_mailbox_review from public, anon, authenticated;

-- Désactive l'ancien chemin à boîte unique pour le service de synchronisation.
revoke execute on function public.graph_acquire_lease(uuid), public.graph_save_cursor(uuid,text), public.graph_release_lease(uuid), public.graph_import_message(text,text,text,text,text[],text,text,timestamptz,boolean) from service_role;

create function public.graph_mailbox_acquire(p_mailbox text, p_token uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare cursor_url text;
begin
  if p_token is null then raise exception 'Token required'; end if;
  if not exists (select 1 from public.monitored_aliases where address=p_mailbox and active) then
    raise exception 'Mailbox not configured or inactive';
  end if;
  update public.graph_mailbox_state set lease_token=p_token, lease_until=now()+interval '5 minutes', updated_at=now()
    where mailbox=p_mailbox and (lease_until is null or lease_until < now()) returning coalesce(next_url,'') into cursor_url;
  if not found then return null; end if;
  return cursor_url;
end; $$;

create function public.graph_mailbox_save(p_mailbox text, p_token uuid, p_url text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if nullif(p_url,'') is null then raise exception 'Cursor required'; end if;
  update public.graph_mailbox_state set next_url=p_url, lease_until=now()+interval '5 minutes', updated_at=now()
    where mailbox=p_mailbox and lease_token=p_token and lease_until>now();
  return found;
end; $$;

create function public.graph_mailbox_release(p_mailbox text, p_token uuid) returns void
language sql security definer set search_path = '' as $$
  update public.graph_mailbox_state set lease_token=null, lease_until=null where mailbox=p_mailbox and lease_token=p_token;
$$;

create function public.graph_mailbox_import(
 p_mailbox text, p_token uuid, p_graph_id text, p_conversation_id text,
 p_sender_email text, p_sender_name text, p_subject text, p_body text,
 p_received_at timestamptz, p_has_attachments boolean
) returns text language plpgsql security definer set search_path = '' as $$
declare t public.tickets%rowtype; mailbox_category bigint; matches integer; target uuid; previous_status public.ticket_status;
begin
  if nullif(trim(p_graph_id),'') is null or nullif(trim(p_sender_email),'') is null then raise exception 'Invalid message'; end if;
  -- Le verrou de ligne empêche la reprise du bail pendant cette transaction.
  perform 1 from public.graph_mailbox_state where mailbox=p_mailbox and lease_token=p_token and lease_until>now() for share;
  if not found then raise exception 'Mailbox lease expired'; end if;
  select category_id into mailbox_category from public.monitored_aliases where address=p_mailbox and active;
  if not found then raise exception 'Mailbox not configured or inactive'; end if;
  -- Les messages envoyés par une boîte surveillée ne deviennent pas des tickets.
  if exists(select 1 from public.monitored_aliases where address=lower(trim(p_sender_email))) then return 'ignored'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_mailbox || ':' || coalesce(nullif(p_conversation_id,''),p_graph_id),0));
  if exists(select 1 from public.graph_mailbox_imports where mailbox=p_mailbox and graph_id=p_graph_id) then return 'duplicate'; end if;
  if exists(select 1 from public.graph_mailbox_review where mailbox=p_mailbox and graph_id=p_graph_id) then return 'review'; end if;
  select count(*), (array_agg(ticket_id))[1] into matches, target from public.graph_mailbox_conversations
    where mailbox=p_mailbox and conversation_id=nullif(p_conversation_id,'');
  if matches>1 then
    insert into public.graph_mailbox_review(mailbox,graph_id,reason) values(p_mailbox,p_graph_id,'Conversation liée à plusieurs tickets'); return 'review';
  end if;
  if matches=1 then
    select * into t from public.tickets where id=target for update;
    if lower(t.sender_email)<>lower(trim(p_sender_email)) then
      insert into public.graph_mailbox_review(mailbox,graph_id,reason) values(p_mailbox,p_graph_id,'Expéditeur différent du ticket existant'); return 'review';
    end if;
  else
    insert into public.tickets(subject,sender_name,sender_email,recipient_address,category_id,created_at,updated_at)
      values(coalesce(nullif(trim(p_subject),''),'(Sans objet)'),nullif(trim(p_sender_name),''),lower(trim(p_sender_email)),p_mailbox,mailbox_category,coalesce(p_received_at,now()),now()) returning * into t;
    if nullif(p_conversation_id,'') is not null then
      insert into public.graph_mailbox_conversations(mailbox,conversation_id,ticket_id) values(p_mailbox,p_conversation_id,t.id);
    end if;
    insert into public.ticket_events(ticket_id,event_type,new_value) values(t.id,'created','Message entrant');
  end if;
  insert into public.ticket_messages(ticket_id,kind,body,created_at)
    values(t.id,'incoming',coalesce(nullif(trim(p_body),''),'(Message sans texte)'),coalesce(p_received_at,now()));
  insert into public.graph_mailbox_imports(mailbox,graph_id,ticket_id) values(p_mailbox,p_graph_id,t.id);
  insert into public.ticket_events(ticket_id,event_type,new_value) values(t.id,'incoming','Message client reçu');
  if p_has_attachments then
    insert into public.ticket_events(ticket_id,event_type,new_value) values(t.id,'attachments_pending','Pièces jointes non importées : consulter Outlook');
  end if;
  previous_status:=t.status;
  if previous_status in ('Résolu','Fermé') then
    update public.tickets set status='En cours',updated_at=now() where id=t.id;
    insert into public.ticket_events(ticket_id,event_type,old_value,new_value) values(t.id,'status',previous_status::text,'En cours');
  else update public.tickets set updated_at=now() where id=t.id; end if;
  return 'imported';
end; $$;

revoke all on function public.graph_mailbox_acquire(text,uuid), public.graph_mailbox_save(text,uuid,text), public.graph_mailbox_release(text,uuid), public.graph_mailbox_import(text,uuid,text,text,text,text,text,text,timestamptz,boolean) from public, anon, authenticated;
grant execute on function public.graph_mailbox_acquire(text,uuid), public.graph_mailbox_save(text,uuid,text), public.graph_mailbox_release(text,uuid), public.graph_mailbox_import(text,uuid,text,text,text,text,text,text,timestamptz,boolean) to service_role;
