-- Documents internes uniquement. Aucun partage public ni suppression depuis l'application.
-- Ne pas appliquer avant vérification des migrations de confidentialité des tickets.
insert into storage.buckets (id, name, public, file_size_limit)
values ('ticket-documents', 'ticket-documents', false, null);

-- Le contrôle ne dépend pas de la politique tickets_read, qui doit aussi être déployée.
create function public.can_access_ticket_document(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}--[A-Za-z0-9._-]{1,120}$'
    and exists (
      select 1 from public.tickets t
      join public.profiles p on p.id = auth.uid() and p.active
      where t.id::text = split_part(p_name, '/', 1)
        and (p.role = 'admin' or t.assignee_id = p.id)
    );
$$;
revoke all on function public.can_access_ticket_document(text) from public, anon;
grant execute on function public.can_access_ticket_document(text) to authenticated;

create policy ticket_documents_select on storage.objects for select to authenticated
  using (bucket_id = 'ticket-documents' and public.can_access_ticket_document(name));
create policy ticket_documents_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'ticket-documents' and public.can_access_ticket_document(name));
-- Aucune politique UPDATE/DELETE : pas d'écrasement ni de suppression par les utilisateurs.
