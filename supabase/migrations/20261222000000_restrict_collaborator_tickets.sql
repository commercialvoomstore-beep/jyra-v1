-- Les collaborateurs ne lisent que les tickets dont ils sont actuellement responsables.
-- Les administrateurs actifs conservent la visibilité globale.
drop policy tickets_read on public.tickets;
create policy tickets_read on public.tickets for select to authenticated
using ((select public.is_active_user()) and ((select public.is_admin()) or assignee_id = (select auth.uid())));

drop policy messages_read on public.ticket_messages;
create policy messages_read on public.ticket_messages for select to authenticated
using ((select public.is_active_user()) and exists (
  select 1 from public.tickets t where t.id = ticket_messages.ticket_id
));

drop policy events_read on public.ticket_events;
create policy events_read on public.ticket_events for select to authenticated
using ((select public.is_active_user()) and exists (
  select 1 from public.tickets t where t.id = ticket_events.ticket_id
));

-- L'attribution est réservée aux administrateurs : un collaborateur ne peut pas
-- s'approprier par RPC un ticket qui ne lui est pas visible.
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
