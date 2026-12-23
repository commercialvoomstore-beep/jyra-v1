-- Préparation uniquement : aucun lancement automatique, aucun changement du curseur courant.
create table public.graph_backfill_state (
  mailbox text primary key references public.graph_mailbox_state(mailbox),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  next_url text,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  check (starts_at < ends_at)
);
alter table public.graph_backfill_state enable row level security;
revoke all on public.graph_backfill_state from public, anon, authenticated;
grant select on public.graph_backfill_state to service_role;

-- La synchronisation normale et la reprise historique utilisent le même bail par boîte.
create function public.graph_backfill_save(p_mailbox text, p_token uuid, p_url text, p_complete boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_complete is null or (not p_complete and nullif(p_url,'') is null) or (p_complete and p_url is not null) then
    raise exception 'Invalid backfill checkpoint';
  end if;
  perform 1 from public.graph_mailbox_state where mailbox=p_mailbox and lease_token=p_token and lease_until>now() for update;
  if not found then return false; end if;
  update public.graph_backfill_state set next_url=p_url, completed_at=case when p_complete then now() else null end, updated_at=now()
    where mailbox=p_mailbox and completed_at is null;
  return found;
end; $$;
revoke all on function public.graph_backfill_save(text,uuid,text,boolean) from public, anon, authenticated;
grant execute on function public.graph_backfill_save(text,uuid,text,boolean) to service_role;

create function public.graph_backfill_import(
 p_mailbox text, p_token uuid, p_graph_id text, p_conversation_id text,
 p_sender_email text, p_sender_name text, p_subject text, p_body text,
 p_received_at timestamptz, p_has_attachments boolean
) returns text language plpgsql security definer set search_path = '' as $$
declare t public.tickets%rowtype; mailbox_category bigint; matches integer; target uuid; historical_start timestamptz; historical_end timestamptz;
begin
  -- Le verrou de ligne empêche la reprise du bail pendant cette transaction.
  perform 1 from public.graph_mailbox_state where mailbox=p_mailbox and lease_token=p_token and lease_until>now() for share;
  if not found then raise exception 'Mailbox lease expired'; end if;
  select starts_at, ends_at into historical_start, historical_end
    from public.graph_backfill_state where mailbox=p_mailbox and completed_at is null for share;
  if not found then raise exception 'Backfill is not active'; end if;
  if p_received_at is null then raise exception 'Message receipt date required'; end if;
  if p_received_at < historical_start or p_received_at >= historical_end then return 'ignored_outside_window'; end if;
  if nullif(trim(p_graph_id),'') is null or nullif(trim(p_sender_email),'') is null then raise exception 'Invalid message'; end if;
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
  -- Un message historique ne change ni le statut ni la date de mise à jour du ticket existant.
  return 'imported';
end; $$;

revoke all on function public.graph_backfill_import(text,uuid,text,text,text,text,text,text,timestamptz,boolean) from public, anon, authenticated;
grant execute on function public.graph_backfill_import(text,uuid,text,text,text,text,text,text,timestamptz,boolean) to service_role;
