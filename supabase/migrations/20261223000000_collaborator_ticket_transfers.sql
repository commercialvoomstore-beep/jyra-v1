-- Un collaborateur actif peut transférer uniquement un ticket actuellement à sa charge.
-- L'administrateur garde l'attribution globale et peut aussi libérer un ticket.
create or replace function public.assign_ticket(p_ticket_id uuid, p_assignee_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.tickets%rowtype; actor uuid := auth.uid();
begin
  if not public.is_active_user() then raise exception 'Accès refusé'; end if;
  select * into t from public.tickets where id = p_ticket_id for update;
  if not found then raise exception 'Ticket introuvable'; end if;
  if not public.is_admin() and (t.assignee_id is distinct from actor or p_assignee_id is null) then
    raise exception 'Vous pouvez uniquement transférer un ticket qui vous est attribué';
  end if;
  if p_assignee_id is not null and not exists (select 1 from public.profiles where id = p_assignee_id and active) then
    raise exception 'Responsable invalide ou désactivé';
  end if;
  if t.assignee_id is not distinct from p_assignee_id then return; end if;
  update public.tickets set assignee_id = p_assignee_id,
    status = case when status = 'Nouveau' and p_assignee_id is not null then 'Attribué'::public.ticket_status else status end,
    updated_at = now() where id = p_ticket_id;
  -- Auteur, ancien responsable, nouveau responsable et date sont conservés ensemble.
  insert into public.ticket_events(ticket_id, actor_id, event_type, old_value, new_value)
    values (p_ticket_id, actor, 'assignment', t.assignee_id::text, p_assignee_id::text);
  if t.status = 'Nouveau' and p_assignee_id is not null then
    insert into public.ticket_events(ticket_id, actor_id, event_type, old_value, new_value)
      values (p_ticket_id, actor, 'status', 'Nouveau', 'Attribué');
  end if;
end; $$;
revoke all on function public.assign_ticket(uuid, uuid) from public, anon;
grant execute on function public.assign_ticket(uuid, uuid) to authenticated;
