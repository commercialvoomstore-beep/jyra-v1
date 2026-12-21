-- Les changements de rôle passent par une fonction réservée aux administrateurs actifs.
create table public.profile_role_events (
  id bigint generated always as identity primary key,
  profile_id uuid references public.profiles(id) on delete set null,
  actor_id uuid references public.profiles(id) on delete set null,
  old_role public.app_role not null,
  new_role public.app_role not null,
  created_at timestamptz not null default now()
);
alter table public.profile_role_events enable row level security;
revoke all on public.profile_role_events from public, anon, authenticated;
grant select on public.profile_role_events to authenticated;
create policy profile_role_events_read_admin on public.profile_role_events for select to authenticated using ((select public.is_admin()));

create function public.set_profile_role(p_profile_id uuid, p_role public.app_role) returns void
language plpgsql security definer set search_path = '' as $$
declare target public.profiles%rowtype; actor uuid := auth.uid();
begin
  -- Tous les changements via cette fonction sont sérialisés afin de protéger le dernier administrateur.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('monjyra-profile-roles', 0));
  if not public.is_admin() then raise exception 'Accès réservé aux administrateurs actifs'; end if;
  if p_profile_id is null or p_role is null then raise exception 'Profil et rôle requis'; end if;
  select * into target from public.profiles where id=p_profile_id for update;
  if not found or not target.active then raise exception 'Profil introuvable ou désactivé'; end if;
  if target.role = p_role then return; end if;
  if target.role = 'admin' and p_role <> 'admin' and
      (select count(*) from public.profiles where active and role='admin') <= 1 then
    raise exception 'Impossible de retirer les droits du dernier administrateur actif';
  end if;
  update public.profiles set role=p_role where id=p_profile_id;
  insert into public.profile_role_events(profile_id,actor_id,old_role,new_role)
    values(p_profile_id,actor,target.role,p_role);
end; $$;
revoke all on function public.set_profile_role(uuid, public.app_role) from public, anon;
grant execute on function public.set_profile_role(uuid, public.app_role) to authenticated;
