-- Préserve l'original HTML des seuls nouveaux messages, sans modifier les textes existants.
-- Le contenu HTML est non fiable : ne jamais l'afficher sans assainissement et isolation.
alter table public.ticket_messages add column body_html text;
alter table public.ticket_messages add constraint ticket_messages_html_limit
  check (body_html is null or (kind='incoming' and octet_length(body_html)<=1048576));

-- Copie du chemin normal : mêmes droits, dates limites, déduplication et bail.
-- Déployer uniquement après 20261229000000_ticket_closure_lock.sql.
create function public.graph_mailbox_import_rich(
 p_mailbox text, p_token uuid, p_graph_id text, p_conversation_id text,
 p_sender_email text, p_sender_name text, p_subject text, p_body text,
 p_received_at timestamptz, p_has_attachments boolean, p_body_html text
) returns text language plpgsql security definer set search_path = '' as $$
declare t public.tickets%rowtype; mailbox_category bigint; matches integer; target uuid; previous_status public.ticket_status; cutoff timestamptz;
begin
  -- Le verrou de ligne empêche la reprise du bail pendant cette transaction.
  select import_after into cutoff from public.graph_mailbox_state where mailbox=p_mailbox and lease_token=p_token and lease_until>now() for share;
  if not found then raise exception 'Mailbox lease expired'; end if;
  if cutoff is null then raise exception 'Mailbox activation date not configured'; end if;
  if p_received_at is null then raise exception 'Message receipt date required'; end if;
  if p_received_at < cutoff then return 'ignored_old'; end if;
  if p_body_html is not null and octet_length(p_body_html)>1048576 then raise exception 'Message HTML too large'; end if;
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
  insert into public.ticket_messages(ticket_id,kind,body,body_html,created_at)
    values(t.id,'incoming',coalesce(nullif(trim(p_body),''),'(Message sans texte)'),nullif(p_body_html,''),coalesce(p_received_at,now()));
  insert into public.graph_mailbox_imports(mailbox,graph_id,ticket_id) values(p_mailbox,p_graph_id,t.id);
  insert into public.ticket_events(ticket_id,event_type,new_value) values(t.id,'incoming','Message client reçu');
  if p_has_attachments then
    insert into public.ticket_events(ticket_id,event_type,new_value) values(t.id,'attachments_pending','Pièces jointes non importées : consulter Outlook');
  end if;
  previous_status:=t.status;
  if previous_status = 'Résolu' then
    update public.tickets set status='En cours',updated_at=now() where id=t.id;
    insert into public.ticket_events(ticket_id,event_type,old_value,new_value) values(t.id,'status',previous_status::text,'En cours');
  else update public.tickets set updated_at=now() where id=t.id; end if;
  return 'imported';
end; $$;


revoke all on function public.graph_mailbox_import_rich(text,uuid,text,text,text,text,text,text,timestamptz,boolean,text) from public, anon, authenticated;
grant execute on function public.graph_mailbox_import_rich(text,uuid,text,text,text,text,text,text,timestamptz,boolean,text) to service_role;
