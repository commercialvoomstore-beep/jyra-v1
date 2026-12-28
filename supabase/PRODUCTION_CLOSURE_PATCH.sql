-- Correctif ponctuel de fermeture pour une base ayant déjà les fondations et le stockage privé.
-- À exécuter une seule fois, après vérification d'une sauvegarde et des prérequis.
-- Les modifications sont atomiques : une condition imprévue annule toute la transaction.
begin;

-- Préserve les fonctions présentes et n'ajoute le contrôle qu'aux points vérifiés.
do $patch$
declare
  r record;
  definition text;
  occurrences integer;
  lock_check text := 'if t.status = ''Fermé'' then raise exception ''Ticket fermé : rouvrez-le avant toute modification''; end if;';
begin
  for r in select * from (values
    ('public.update_ticket_details(uuid,public.ticket_status,public.ticket_priority,bigint)',
     'if p_status is null or p_priority is null or p_category_id is null then', lock_check),
    ('public.add_internal_note(uuid,text)',
     'if p_body is null or length(trim(p_body)) = 0 or length(p_body) > 20000 then', lock_check),
    ('public.assign_ticket(uuid,uuid)',
     'if p_assignee_id is not null and not exists', lock_check)
  ) as targets(signature, marker, prefix)
  loop
    select pg_get_functiondef(p.oid) into definition from pg_proc p
      where p.oid=to_regprocedure(r.signature) and p.prosecdef;
    if definition is null then raise exception 'Fonction requise absente ou inattendue : %', r.signature; end if;
    if position(lock_check in definition)>0 then raise exception 'Correctif déjà présent : %', r.signature; end if;
    occurrences := (length(definition)-length(replace(definition,r.marker,'')))/length(r.marker);
    if occurrences <> 1 then raise exception 'Point de modification inattendu pour % : % occurrence(s)', r.signature, occurrences; end if;
    execute replace(definition,r.marker,r.prefix || chr(10) || '  ' || r.marker);
  end loop;
end; $patch$;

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


-- Modification minimale de la fonction Graph existante, sans en écraser les autres règles.
do $patch$
declare
  definition text;
  old_condition text := 'if previous_status in (''Résolu'',''Fermé'') then';
  new_condition text := 'if previous_status = ''Résolu'' then';
  occurrences integer;
begin
  select pg_get_functiondef(p.oid) into definition from pg_proc p
    where p.oid=to_regprocedure('public.graph_mailbox_import(text,uuid,text,text,text,text,text,text,timestamptz,boolean)') and p.prosecdef;
  if definition is null then raise exception 'Fonction Graph requise absente ou inattendue'; end if;
  occurrences := (length(definition)-length(replace(definition,old_condition,'')))/length(old_condition);
  if occurrences <> 1 then raise exception 'Condition Graph inattendue : % occurrence(s)', occurrences; end if;
  execute replace(definition,old_condition,new_condition);
end; $patch$;

-- Demande le rafraîchissement du cache API après validation de la transaction.
notify pgrst, 'reload schema';
commit;
