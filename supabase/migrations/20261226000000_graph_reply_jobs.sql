-- Prototype : prépare les envois, sans activer ni planifier d'envoi.
create table public.graph_reply_jobs (
  request_id uuid primary key,
  ticket_id uuid not null references public.tickets(id),
  requested_by uuid not null references public.profiles(id),
  mailbox text not null references public.monitored_aliases(address),
  recipient_email text not null,
  graph_message_id text not null,
  body text not null check (length(trim(body)) between 1 and 20000),
  status text not null default 'pending' check (status in ('pending','sending','accepted','failed','unknown')),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
alter table public.graph_reply_jobs enable row level security;
revoke all on public.graph_reply_jobs from public, anon, authenticated;

-- L'identité provient exclusivement du JWT, jamais du navigateur.
create function public.graph_reply_prepare(p_request_id uuid, p_ticket_id uuid, p_body text)
returns text language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); t public.tickets%rowtype; current_job public.graph_reply_jobs%rowtype; graph_id text;
begin
  if actor is null or p_request_id is null or p_ticket_id is null
    or p_body is null or length(trim(p_body)) not between 1 and 20000 then
    raise exception 'Invalid request';
  end if;
  if not exists (select 1 from public.profiles where id=actor and active) then raise exception 'Not authorized'; end if;
  select * into t from public.tickets where id=p_ticket_id for share;
  if not found then raise exception 'Ticket unavailable'; end if;
  if not exists (select 1 from public.profiles where id=actor and active and (role='admin' or t.assignee_id=actor)) then
    raise exception 'Not authorized';
  end if;
  select * into current_job from public.graph_reply_jobs where request_id=p_request_id;
  if found then
    if current_job.requested_by<>actor or current_job.ticket_id<>p_ticket_id or current_job.body<>trim(p_body) then
      raise exception 'Request id already used';
    end if;
    return current_job.status;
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
revoke all on function public.graph_reply_prepare(uuid,uuid,text) from public, anon;
grant execute on function public.graph_reply_prepare(uuid,uuid,text) to authenticated;

-- Un seul appel peut revendiquer une demande ; on revérifie les droits au moment de la revendication.
create function public.graph_reply_claim(p_request_id uuid, p_actor uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare j public.graph_reply_jobs%rowtype; t public.tickets%rowtype;
begin
  select * into j from public.graph_reply_jobs where request_id=p_request_id for update;
  if not found or j.requested_by is distinct from p_actor or j.status<>'pending' then return null; end if;
  select * into t from public.tickets where id=j.ticket_id for share;
  if not found or not exists(select 1 from public.profiles where id=p_actor and active and (role='admin' or t.assignee_id=p_actor)) then
    update public.graph_reply_jobs set status='failed',finished_at=now() where request_id=p_request_id;
    return null;
  end if;
  update public.graph_reply_jobs set status='sending' where request_id=p_request_id;
  return jsonb_build_object('mailbox',j.mailbox,'recipient_email',j.recipient_email,'graph_message_id',j.graph_message_id,'body',j.body);
end; $$;
revoke all on function public.graph_reply_claim(uuid,uuid) from public, anon, authenticated;
grant execute on function public.graph_reply_claim(uuid,uuid) to service_role;

-- accepted = accepté par Graph, pas une preuve de réception par le destinataire.
create function public.graph_reply_finish(p_request_id uuid, p_result text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare j public.graph_reply_jobs%rowtype;
begin
  if p_result is null or p_result not in ('accepted','failed','unknown') then raise exception 'Invalid result'; end if;
  select * into j from public.graph_reply_jobs where request_id=p_request_id for update;
  if not found or j.status<>'sending' then return false; end if;
  if p_result='accepted' then
    insert into public.ticket_messages(ticket_id,kind,body,author_id) values(j.ticket_id,'outgoing',j.body,j.requested_by);
    insert into public.ticket_events(ticket_id,actor_id,event_type,new_value) values(j.ticket_id,j.requested_by,'outgoing','Réponse acceptée par Microsoft Graph');
  end if;
  update public.graph_reply_jobs set status=p_result,finished_at=now() where request_id=p_request_id;
  return true;
end; $$;
revoke all on function public.graph_reply_finish(uuid,text) from public, anon, authenticated;
grant execute on function public.graph_reply_finish(uuid,text) to service_role;
