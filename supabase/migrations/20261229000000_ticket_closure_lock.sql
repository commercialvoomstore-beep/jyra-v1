-- Verrouillage d'un ticket fermé ; la lecture reste disponible.
create or replace function public.update_ticket_details(p_ticket_id uuid, p_status public.ticket_status, p_priority public.ticket_priority, p_category_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.tickets%rowtype; actor uuid := auth.uid();
begin
  if not public.is_active_user() then raise exception 'Accès refusé'; end if;
  select * into t from public.tickets where id = p_ticket_id for update;
  if not found then raise exception 'Ticket introuvable'; end if;
  if not public.is_admin() and t.assignee_id is distinct from actor then raise exception 'Modification non autorisée'; end if;
  if t.status = 'Fermé' then raise exception 'Ticket fermé : rouvrez-le avant toute modification'; end if;
  if p_status is null or p_priority is null or p_category_id is null then raise exception 'Champs requis'; end if;
  if not exists (select 1 from public.categories where id = p_category_id) then raise exception 'Catégorie invalide'; end if;
  update public.tickets set status = p_status, priority = p_priority, category_id = p_category_id, updated_at = now() where id = p_ticket_id;
  if t.status is distinct from p_status then
    insert into public.ticket_events(ticket_id, actor_id, event_type, old_value, new_value) values (p_ticket_id, actor, 'status', t.status::text, p_status::text);
  end if;
  if t.priority is distinct from p_priority then
    insert into public.ticket_events(ticket_id, actor_id, event_type, old_value, new_value) values (p_ticket_id, actor, 'priority', t.priority::text, p_priority::text);
  end if;
  if t.category_id is distinct from p_category_id then
    insert into public.ticket_events(ticket_id, actor_id, event_type, old_value, new_value) values (p_ticket_id, actor, 'category', t.category_id::text, p_category_id::text);
  end if;
end; $$;


create or replace function public.add_internal_note(p_ticket_id uuid, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t public.tickets%rowtype; actor uuid := auth.uid(); message_id uuid;
begin
  if not public.is_active_user() then raise exception 'Accès refusé'; end if;
  select * into t from public.tickets where id = p_ticket_id for update;
  if not found then raise exception 'Ticket introuvable'; end if;
  if not public.is_admin() and t.assignee_id is distinct from actor then raise exception 'Commentaire non autorisé'; end if;
  if t.status = 'Fermé' then raise exception 'Ticket fermé : rouvrez-le avant toute modification'; end if;
  if p_body is null or length(trim(p_body)) = 0 or length(p_body) > 20000 then raise exception 'Note invalide'; end if;
  insert into public.ticket_messages(ticket_id, kind, body, author_id) values (p_ticket_id, 'internal_note', trim(p_body), actor) returning id into message_id;
  insert into public.ticket_events(ticket_id, actor_id, event_type, new_value) values (p_ticket_id, actor, 'internal_note', message_id::text);
  update public.tickets set updated_at = now() where id = p_ticket_id;
  return message_id;
end; $$;

-- L’attribution et la réattribution sont réservées aux administrateurs actifs.
-- Cette migration remplace la fonction de transfert introduite précédemment.
create or replace function public.assign_ticket(p_ticket_id uuid, p_assignee_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.tickets%rowtype; actor uuid := auth.uid();
begin
  if not public.is_admin() then raise exception 'Attribution réservée aux administrateurs actifs'; end if;
  select * into t from public.tickets where id = p_ticket_id for update;
  if not found then raise exception 'Ticket introuvable'; end if;
  if t.status = 'Fermé' then raise exception 'Ticket fermé : rouvrez-le avant toute modification'; end if;
  if p_assignee_id is not null and not exists (select 1 from public.profiles where id = p_assignee_id and active) then
    raise exception 'Responsable invalide ou désactivé';
  end if;
  if t.assignee_id is not distinct from p_assignee_id then return; end if;
  update public.tickets set assignee_id = p_assignee_id,
    status = case when status = 'Nouveau' and p_assignee_id is not null then 'Attribué'::public.ticket_status else status end,
    updated_at = now() where id = p_ticket_id;
  insert into public.ticket_events(ticket_id, actor_id, event_type, old_value, new_value)
    values (p_ticket_id, actor, 'assignment', t.assignee_id::text, p_assignee_id::text);
  if t.status = 'Nouveau' and p_assignee_id is not null then
    insert into public.ticket_events(ticket_id, actor_id, event_type, old_value, new_value)
      values (p_ticket_id, actor, 'status', 'Nouveau', 'Attribué');
  end if;
end; $$;

-- La réouverture est une opération distincte, tracée et autorisée au responsable ou à l'administrateur.
create function public.reopen_ticket(p_ticket_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.tickets%rowtype; actor uuid := auth.uid();
begin
  if not public.is_active_user() then raise exception 'Accès refusé'; end if;
  select * into t from public.tickets where id=p_ticket_id for update;
  if not found then raise exception 'Ticket introuvable'; end if;
  if not public.is_admin() and t.assignee_id is distinct from actor then raise exception 'Réouverture non autorisée'; end if;
  if t.status <> 'Fermé' then raise exception 'Ce ticket n’est pas fermé'; end if;
  update public.tickets set status='En cours',updated_at=now() where id=p_ticket_id;
  insert into public.ticket_events(ticket_id,actor_id,event_type,old_value,new_value)
    values(p_ticket_id,actor,'status','Fermé','En cours');
end; $$;
revoke all on function public.reopen_ticket(uuid) from public, anon;
grant execute on function public.reopen_ticket(uuid) to authenticated;

-- La lecture des fichiers reste permise ; l'ajout exige un ticket ouvert.
-- Le verrou du ticket coordonne l'insertion de l'objet et la fermeture.
create function public.can_upload_ticket_document(p_name text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare permitted boolean;
begin
  if not coalesce(public.can_access_ticket_document(p_name), false) then return false; end if;
  select t.status <> 'Fermé' into permitted from public.tickets t
    join public.profiles p on p.id=auth.uid() and p.active
    where t.id::text=split_part(p_name,'/',1) and (p.role='admin' or t.assignee_id=p.id)
    for share of t;
  return coalesce(permitted,false);
end; $$;
revoke all on function public.can_upload_ticket_document(text) from public, anon;
grant execute on function public.can_upload_ticket_document(text) to authenticated;
drop policy ticket_documents_insert on storage.objects;
create policy ticket_documents_insert on storage.objects for insert to authenticated
  with check (bucket_id='ticket-documents' and public.can_upload_ticket_document(name));

-- Un nouveau message est enregistré même sur un ticket fermé, sans le rouvrir automatiquement.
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
  if previous_status = 'Résolu' then
    update public.tickets set status='En cours',updated_at=now() where id=t.id;
    insert into public.ticket_events(ticket_id,event_type,old_value,new_value) values(t.id,'status',previous_status::text,'En cours');
  else update public.tickets set updated_at=now() where id=t.id; end if;
  return 'imported';
end; $$;

