-- Préparation : aucun envoi et aucune activation automatique.
alter table public.graph_reply_jobs drop constraint graph_reply_jobs_status_check;
alter table public.graph_reply_jobs add constraint graph_reply_jobs_status_check
  check (status in ('pending','sending','accepted','failed','unknown','reviewed_sent','reviewed_not_sent'));
-- Tombstones prevent a request cancelled before arrival from being sent later.
create table public.graph_reply_abandoned (
  request_id uuid primary key,
  ticket_id uuid not null references public.tickets(id),
  abandoned_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
alter table public.graph_reply_abandoned enable row level security;
revoke all on public.graph_reply_abandoned from public, anon, authenticated;
create index graph_reply_jobs_ticket_status_created_idx on public.graph_reply_jobs(ticket_id,status,created_at desc);
-- Bloque une nouvelle demande tant qu'une précédente est en cours ou incertaine.
create or replace function public.graph_reply_prepare(p_request_id uuid, p_ticket_id uuid, p_body text)
returns text language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); t public.tickets%rowtype; current_job public.graph_reply_jobs%rowtype; graph_id text;
begin
  if actor is null or p_request_id is null or p_ticket_id is null
    or p_body is null or length(trim(p_body)) not between 1 and 20000 then
    raise exception 'Invalid request';
  end if;
  if not exists (select 1 from public.profiles where id=actor and active) then raise exception 'Not authorized'; end if;
  select * into t from public.tickets where id=p_ticket_id for update;
  if not found then raise exception 'Ticket unavailable'; end if;
  if not exists (select 1 from public.profiles where id=actor and active and (role='admin' or t.assignee_id=actor)) then
    raise exception 'Not authorized';
  end if;
  -- Serialize globally unique request IDs across different tickets and cancellation paths.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('graph-reply-request:' || p_request_id::text, 0));
  -- Une demande annulée avant son arrivée ne peut jamais être envoyée plus tard.
  if exists(select 1 from public.graph_reply_abandoned where request_id=p_request_id) then
    if not exists(select 1 from public.graph_reply_abandoned where request_id=p_request_id and ticket_id=p_ticket_id and abandoned_by=actor) then
      raise exception 'Request id already used';
    end if;
    return 'failed';
  end if;
  select * into current_job from public.graph_reply_jobs where request_id=p_request_id;
  if found then
    if current_job.requested_by<>actor or current_job.ticket_id<>p_ticket_id or current_job.body<>trim(p_body) then
      raise exception 'Request id already used';
    end if;
    return current_job.status;
  end if;
  -- Le verrou du ticket sérialise les nouvelles demandes de tous les utilisateurs.
  -- Les résultats incertains exigent une vérification humaine avant une autre réponse.
  if exists(select 1 from public.graph_reply_jobs where ticket_id=t.id and status in ('pending','sending','unknown')) then
    raise exception 'Previous reply requires review';
  end if;
  if not exists(select 1 from public.monitored_aliases where address=t.recipient_address and active) then raise exception 'Mailbox unavailable'; end if;
  -- L'identifiant est issu de la base, jamais fourni par le client.
  select i.graph_id into graph_id from public.graph_mailbox_imports i
    where i.mailbox=t.recipient_address and i.ticket_id=t.id order by i.imported_at desc, i.graph_id desc limit 1;
  if graph_id is null then raise exception 'Source message unavailable'; end if;
  insert into public.graph_reply_jobs(request_id,ticket_id,requested_by,mailbox,recipient_email,graph_message_id,body)
    values(p_request_id,p_ticket_id,actor,t.recipient_address,lower(trim(t.sender_email)),graph_id,trim(p_body))
    on conflict (request_id) do nothing;
  select * into current_job from public.graph_reply_jobs where request_id=p_request_id;
  if current_job.requested_by<>actor or current_job.ticket_id<>p_ticket_id or current_job.body<>trim(p_body) then
    raise exception 'Request id already used';
  end if;
  return current_job.status;
end; $$;

-- Expose uniquement le suivi utile aux personnes actuellement autorisées sur le ticket.
create function public.graph_reply_ticket_state(p_ticket_id uuid, p_request_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); t public.tickets%rowtype; j public.graph_reply_jobs%rowtype; actor_admin boolean; tracked_status text;
begin
  if actor is null or p_ticket_id is null then raise exception 'Not authorized'; end if;
  select * into t from public.tickets where id=p_ticket_id;
  if not found or not exists(select 1 from public.profiles where id=actor and active and (role='admin' or t.assignee_id=actor)) then
    raise exception 'Not authorized';
  end if;
  if p_request_id is not null then
    select status into tracked_status from public.graph_reply_jobs where ticket_id=p_ticket_id and request_id=p_request_id;
    if not found and exists(select 1 from public.graph_reply_abandoned where ticket_id=p_ticket_id and request_id=p_request_id) then
      tracked_status := 'failed';
    end if;
  end if;
  select * into j from public.graph_reply_jobs where ticket_id=p_ticket_id
    order by case when status in ('pending','sending','unknown') then 0 else 1 end, created_at desc, request_id desc limit 1;
  if not found then
    if tracked_status is null then return null; end if;
    return jsonb_build_object('tracked_request_id',p_request_id,'tracked_status',tracked_status);
  end if;
  select exists(select 1 from public.profiles where id=actor and active and role='admin') into actor_admin;
  return jsonb_build_object(
    'request_id',j.request_id,'status',j.status,'created_at',j.created_at,
    'tracked_request_id',case when tracked_status is not null then p_request_id else null end,'tracked_status',tracked_status,
    'can_cancel',j.status='pending' and (j.requested_by=actor or actor_admin),
    'can_review',j.status='unknown' and actor_admin,
    'review_body',case when j.status='unknown' and actor_admin then j.body else null end,
    'review_after',case when j.status='unknown' then j.finished_at + interval '5 minutes' else null end
  );
end; $$;
revoke all on function public.graph_reply_ticket_state(uuid,uuid) from public, anon;
grant execute on function public.graph_reply_ticket_state(uuid,uuid) to authenticated;


-- Une demande non encore revendiquée peut être annulée sans envoyer de message.
create function public.graph_reply_cancel_pending(p_request_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); j public.graph_reply_jobs%rowtype; t public.tickets%rowtype;
begin
  if actor is null or p_request_id is null then raise exception 'Not authorized'; end if;
  select * into j from public.graph_reply_jobs where request_id=p_request_id for update;
  if not found or j.status<>'pending' then return false; end if;
  select * into t from public.tickets where id=j.ticket_id for share;
  if not found or not exists(select 1 from public.profiles where id=actor and active and (role='admin' or (t.assignee_id=actor and j.requested_by=actor))) then
    raise exception 'Not authorized';
  end if;
  update public.graph_reply_jobs set status='failed',finished_at=now() where request_id=p_request_id;
  insert into public.ticket_events(ticket_id,actor_id,event_type,new_value) values(j.ticket_id,actor,'reply_cancelled','Demande non envoyée annulée');
  return true;
end; $$;
revoke all on function public.graph_reply_cancel_pending(uuid) from public, anon;
grant execute on function public.graph_reply_cancel_pending(uuid) to authenticated;

-- Une décision manuelle ne prouve pas la livraison ; l'administrateur atteste sa vérification.
-- Les demandes en cours (sending) ne sont jamais résolues par cette fonction.
create function public.graph_reply_review_unknown(p_request_id uuid, p_outcome text, p_note text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); j public.graph_reply_jobs%rowtype; target_ticket uuid;
begin
  if actor is null or not exists(select 1 from public.profiles where id=actor and active and role='admin') then raise exception 'Not authorized'; end if;
  if p_request_id is null or p_outcome is null or p_outcome not in ('confirmed_sent','confirmed_not_sent')
    or p_note is null or length(trim(p_note)) not between 10 and 500 then raise exception 'Invalid review'; end if;
  select ticket_id into target_ticket from public.graph_reply_jobs where request_id=p_request_id and status='unknown';
  if not found then return false; end if;
  -- Même ordre que la préparation : verrou du ticket puis de la demande.
  perform 1 from public.tickets where id=target_ticket for no key update;
  if not found then return false; end if;
  select * into j from public.graph_reply_jobs where request_id=p_request_id and status='unknown' for update;
  if not found then return false; end if;
  if j.finished_at is null or j.finished_at > now() - interval '5 minutes' then raise exception 'Review waiting period not elapsed'; end if;
  if p_outcome='confirmed_sent' then
    insert into public.ticket_messages(ticket_id,kind,body,author_id) values(j.ticket_id,'outgoing',j.body,j.requested_by);
    update public.graph_reply_jobs set status='reviewed_sent' where request_id=p_request_id;
  else
    update public.graph_reply_jobs set status='reviewed_not_sent' where request_id=p_request_id;
  end if;
  insert into public.ticket_events(ticket_id,actor_id,event_type,old_value,new_value)
    values(j.ticket_id,actor,'reply_reviewed','unknown',
      case when p_outcome='confirmed_sent' then 'Envoi confirmé manuellement : ' else 'Non-envoi confirmé manuellement : ' end || trim(p_note));
  return true;
end; $$;
revoke all on function public.graph_reply_review_unknown(uuid,text,text) from public, anon;
grant execute on function public.graph_reply_review_unknown(uuid,text,text) to authenticated;


-- Réserve l'identifiant d'une demande jamais arrivée afin de refuser toute arrivée tardive.
-- Cette opération ne résout jamais une demande déjà enregistrée.
create function public.graph_reply_abandon_missing(p_ticket_id uuid, p_request_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); t public.tickets%rowtype; a public.graph_reply_abandoned%rowtype; inserted_count integer;
begin
  if actor is null or p_ticket_id is null or p_request_id is null then raise exception 'Not authorized'; end if;
  select * into t from public.tickets where id=p_ticket_id for update;
  if not found or not exists(select 1 from public.profiles where id=actor and active and (role='admin' or t.assignee_id=actor)) then raise exception 'Not authorized'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('graph-reply-request:' || p_request_id::text, 0));
  if exists(select 1 from public.graph_reply_jobs where request_id=p_request_id) then return false; end if;
  insert into public.graph_reply_abandoned(request_id,ticket_id,abandoned_by) values(p_request_id,p_ticket_id,actor)
    on conflict (request_id) do nothing;
  get diagnostics inserted_count = row_count;
  select * into a from public.graph_reply_abandoned where request_id=p_request_id;
  if a.ticket_id<>p_ticket_id or a.abandoned_by<>actor then raise exception 'Request id already used'; end if;
  if inserted_count=1 then
    insert into public.ticket_events(ticket_id,actor_id,event_type,new_value)
      values(p_ticket_id,actor,'reply_cancelled','Demande non enregistrée bloquée avant son arrivée');
  end if;
  return true;
end; $$;
revoke all on function public.graph_reply_abandon_missing(uuid,uuid) from public, anon;
grant execute on function public.graph_reply_abandon_missing(uuid,uuid) to authenticated;
