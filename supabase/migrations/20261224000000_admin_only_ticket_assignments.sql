-- L’attribution et la réattribution sont réservées aux administrateurs actifs.
-- Cette migration remplace la fonction de transfert introduite précédemment.
create or replace function public.assign_ticket(p_ticket_id uuid, p_assignee_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.tickets%rowtype; actor uuid := auth.uid();
begin
  if not public.is_admin() then raise exception 'Attribution réservée aux administrateurs actifs'; end if;
  select * into t from public.tickets where id = p_ticket_id for update;
  if not found then raise exception 'Ticket introuvable'; end if;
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
revoke all on function public.assign_ticket(uuid, uuid) from public, anon;
grant execute on function public.assign_ticket(uuid, uuid) to authenticated;
