-- Réception Graph : migration additive, à appliquer après ticket_foundations.
create table public.graph_sync_state (
  id boolean primary key default true check (id),
  next_url text,
  lease_token uuid,
  lease_until timestamptz,
  updated_at timestamptz not null default now()
);
insert into public.graph_sync_state(id) values (true);
create table public.graph_conversations (
  conversation_id text not null,
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  primary key (conversation_id, ticket_id)
);
create table public.graph_imported_messages (
  graph_id text primary key,
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  imported_at timestamptz not null default now()
);
-- Les cas ambigus sont conservés pour examen au lieu d'être associés au mauvais client.
create table public.graph_import_review (
  graph_id text primary key,
  reason text not null,
  created_at timestamptz not null default now()
);
alter table public.graph_sync_state enable row level security;
alter table public.graph_conversations enable row level security;
alter table public.graph_imported_messages enable row level security;
alter table public.graph_import_review enable row level security;
revoke all on public.graph_sync_state, public.graph_conversations, public.graph_imported_messages, public.graph_import_review from public, anon, authenticated;

create function public.graph_acquire_lease(p_token uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare result text;
begin
  update public.graph_sync_state set lease_token=p_token, lease_until=now()+interval '5 minutes', updated_at=now()
    where id=true and (lease_until is null or lease_until < now()) returning coalesce(next_url, '') into result;
  if not found then return null; end if;
  return result;
end; $$;
create function public.graph_save_cursor(p_token uuid, p_url text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.graph_sync_state set next_url=p_url, lease_until=now()+interval '5 minutes', updated_at=now()
    where id=true and lease_token=p_token and lease_until > now();
  return found;
end; $$;
create function public.graph_release_lease(p_token uuid) returns void
language sql security definer set search_path = '' as $$
  update public.graph_sync_state set lease_token=null, lease_until=null where id=true and lease_token=p_token;
$$;

create function public.graph_import_message(
 p_graph_id text, p_conversation_id text, p_sender_email text, p_sender_name text,
 p_recipients text[], p_subject text, p_body text, p_received_at timestamptz, p_has_attachments boolean
) returns text language plpgsql security definer set search_path = '' as $$
declare
 t public.tickets%rowtype; alias_address text; alias_category bigint; alias_count integer;
 matches integer; target uuid; previous_status public.ticket_status;
begin
 if nullif(trim(p_graph_id),'') is null or nullif(trim(p_sender_email),'') is null then raise exception 'Invalid message'; end if;
 if exists(select 1 from public.monitored_aliases where address=lower(p_sender_email)) then return 'ignored'; end if;
 -- Sérialise le traitement des messages d'une même conversation et les doublons.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(coalesce(nullif(p_conversation_id,''),p_graph_id), 0));
 if exists(select 1 from public.graph_imported_messages where graph_id=p_graph_id) then return 'duplicate'; end if;
 if exists(select 1 from public.graph_import_review where graph_id=p_graph_id) then return 'review'; end if;
 select count(*), min(address) into alias_count, alias_address from public.monitored_aliases
   where active and address = any(coalesce(p_recipients, array[]::text[]));
 if alias_count > 1 then
   insert into public.graph_import_review(graph_id,reason) values(p_graph_id,'Plusieurs alias surveillés en destinataires'); return 'review';
 end if;
 select count(*), (array_agg(gc.ticket_id))[1] into matches, target
   from public.graph_conversations gc where gc.conversation_id=nullif(p_conversation_id,'');
 if matches > 1 then
   insert into public.graph_import_review(graph_id,reason) values(p_graph_id,'Conversation liée à plusieurs tickets'); return 'review';
 end if;
 if matches = 1 then
   select * into t from public.tickets where id=target for update;
   if lower(t.sender_email) <> lower(p_sender_email) or (alias_count=1 and t.recipient_address<>alias_address) then
     insert into public.graph_import_review(graph_id,reason) values(p_graph_id,'Expéditeur ou alias différent du ticket existant'); return 'review';
   end if;
 else
   if alias_count=0 then return 'ignored'; end if;
   select category_id into alias_category from public.monitored_aliases where address=alias_address;
   insert into public.tickets(subject,sender_name,sender_email,recipient_address,category_id,created_at,updated_at)
     values(coalesce(nullif(trim(p_subject),''),'(Sans objet)'), nullif(trim(p_sender_name),''),lower(p_sender_email),alias_address,alias_category,coalesce(p_received_at,now()),now()) returning * into t;
   if nullif(p_conversation_id,'') is not null then insert into public.graph_conversations values(p_conversation_id,t.id); end if;
   insert into public.ticket_events(ticket_id,event_type,new_value) values(t.id,'created','Message entrant');
 end if;
 insert into public.ticket_messages(ticket_id,kind,body,created_at)
   values(t.id,'incoming',coalesce(nullif(trim(p_body),''),'(Message sans texte)'),coalesce(p_received_at,now()));
 insert into public.graph_imported_messages(graph_id,ticket_id) values(p_graph_id,t.id);
 insert into public.ticket_events(ticket_id,event_type,new_value) values(t.id,'incoming','Message client reçu');
 if p_has_attachments then
   insert into public.ticket_events(ticket_id,event_type,new_value) values(t.id,'attachments_pending','Pièces jointes non importées : consulter Outlook');
 end if;
 previous_status := t.status;
 if previous_status in ('Résolu','Fermé') then
   update public.tickets set status='En cours',updated_at=now() where id=t.id;
   insert into public.ticket_events(ticket_id,event_type,old_value,new_value) values(t.id,'status',previous_status::text,'En cours');
 else update public.tickets set updated_at=now() where id=t.id; end if;
 return 'imported';
end; $$;
revoke all on function public.graph_acquire_lease(uuid), public.graph_save_cursor(uuid,text), public.graph_release_lease(uuid), public.graph_import_message(text,text,text,text,text[],text,text,timestamptz,boolean) from public, anon, authenticated;
grant execute on function public.graph_acquire_lease(uuid), public.graph_save_cursor(uuid,text), public.graph_release_lease(uuid), public.graph_import_message(text,text,text,text,text[],text,text,timestamptz,boolean) to service_role;
