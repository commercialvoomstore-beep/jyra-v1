-- La date de départ doit être activée explicitement par l'administrateur.
-- Aucun ancien message n'est importé ; la migration ne lance aucune synchronisation.
alter table public.graph_mailbox_state add column import_after timestamptz;

create function public.graph_mailbox_acquire_since(p_mailbox text, p_token uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare state public.graph_mailbox_state%rowtype;
begin
  if p_token is null then raise exception 'Token required'; end if;
  if not exists (select 1 from public.monitored_aliases where address=p_mailbox and active) then
    raise exception 'Mailbox not configured or inactive';
  end if;
  if not exists (select 1 from public.graph_mailbox_state where mailbox=p_mailbox and import_after is not null) then
    raise exception 'Mailbox activation date not configured';
  end if;
  update public.graph_mailbox_state set lease_token=p_token, lease_until=now()+interval '5 minutes', updated_at=now()
    where mailbox=p_mailbox and import_after is not null and (lease_until is null or lease_until<now()) returning * into state;
  if not found then return null; end if;
  return jsonb_build_object('next_url', state.next_url, 'import_after', state.import_after);
end; $$;

-- L'ancienne fonction n'applique pas de date de départ et ne doit plus être accessible.
revoke execute on function public.graph_mailbox_acquire(text,uuid) from service_role;
revoke all on function public.graph_mailbox_acquire_since(text,uuid) from public, anon, authenticated;
grant execute on function public.graph_mailbox_acquire_since(text,uuid) to service_role;

create or replace function public.graph_mailbox_import(
 p_mailbox text, p_token uuid, p_graph_id text, p_conversation_id text,
 p_sender_email text, p_sender_name text, p_subject text, p_body text,
 p_received_at timestamptz, p_has_attachments boolean
) returns text language plpgsql security definer set search_path = '' as $$
declare t public.tickets%rowtype; mailbox_category bigint; matches integer; target uuid; previous_status public.ticket_status; cutoff timestamptz;
begin
  -- Le verrou de ligne empêche la reprise du bail pendant cette transaction.
  select import_after into cutoff from public.graph_mailbox_state where mailbox=p_mailbox and lease_token=p_token and lease_until>now() for share;
  if not found then raise exception 'Mailbox lease expired'; end if;
  if cutoff is null then raise exception 'Mailbox activation date not configured'; end if;
  if p_received_at is null then raise exception 'Message receipt date required'; end if;
  if p_received_at < cutoff then return 'ignored_old'; end if;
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
  previous_status:=t.status;
  if previous_status in ('Résolu','Fermé') then
    update public.tickets set status='En cours',updated_at=now() where id=t.id;
    insert into public.ticket_events(ticket_id,event_type,old_value,new_value) values(t.id,'status',previous_status::text,'En cours');
  else update public.tickets set updated_at=now() where id=t.id; end if;
  return 'imported';
end; $$;

