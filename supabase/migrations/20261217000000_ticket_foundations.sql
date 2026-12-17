-- Fondations monjyra. Les modifications métier passent par des fonctions contrôlées ;
-- aucune autorisation d'écriture directe n'est accordée aux utilisateurs connectés.
create extension if not exists pgcrypto;

create type public.app_role as enum ('admin', 'collaborator');
create type public.ticket_status as enum ('Nouveau', 'Attribué', 'En cours', 'En attente du client', 'Résolu', 'Fermé');
create type public.ticket_priority as enum ('Basse', 'Normale', 'Haute', 'Urgente');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (length(trim(display_name)) between 1 and 120),
  role public.app_role not null default 'collaborator',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.categories (
  id bigint generated always as identity primary key,
  name text not null unique
);
create table public.monitored_aliases (
  address text primary key check (address = lower(address)),
  category_id bigint not null references public.categories(id),
  active boolean not null default true
);
insert into public.categories(name) values
 ('Voomnettechnology'), ('Magasin Informatique'), ('Voomstore'), ('Onduleurs'),
 ('Le Grand Bâtiment'), ('Groupes Électrogènes'), ('Licences'), ('Starlink'), ('Entreprise Informatique');
insert into public.monitored_aliases(address, category_id)
select v.address, c.id from (values
 ('contact@voomnettechnology.ci','Voomnettechnology'),
 ('contact@magasininformatique.ci','Magasin Informatique'),
 ('contact@voomstore.ci','Voomstore'), ('contact@onduleurs.ci','Onduleurs'),
 ('contact@legrandbatiment.ci','Le Grand Bâtiment'),
 ('contact@groupeselectrogenes.ci','Groupes Électrogènes'),
 ('contact@licences.ci','Licences'), ('contact@starlinkci.ci','Starlink'),
 ('contact@entrepriseinformatique.ci','Entreprise Informatique')
) as v(address, category) join public.categories c on c.name = v.category;

create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity unique,
  subject text not null,
  sender_name text,
  sender_email text not null,
  -- L'adresse de réception ne change pas lorsque la catégorie est modifiée.
  recipient_address text not null references public.monitored_aliases(address),
  category_id bigint not null references public.categories(id),
  status public.ticket_status not null default 'Nouveau',
  priority public.ticket_priority not null default 'Normale',
  assignee_id uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tickets_assignee_idx on public.tickets(assignee_id);
create index tickets_status_idx on public.tickets(status);
create index tickets_created_at_idx on public.tickets(created_at desc);

-- Les messages Graph entrants seront ajoutés par un traitement serveur ultérieur.
-- Les notes internes ne sont jamais considérées comme des messages à envoyer.
create table public.ticket_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  kind text not null check (kind in ('incoming', 'internal_note', 'outgoing')),
  body text not null check (length(trim(body)) > 0),
  author_id uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index ticket_messages_ticket_idx on public.ticket_messages(ticket_id, created_at);
create table public.ticket_events (
  id bigint generated always as identity primary key,
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  actor_id uuid references public.profiles(id),
  event_type text not null,
  old_value text,
  new_value text,
  created_at timestamptz not null default now()
);
create index ticket_events_ticket_idx on public.ticket_events(ticket_id, created_at);

alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.monitored_aliases enable row level security;
alter table public.tickets enable row level security;
alter table public.ticket_messages enable row level security;
alter table public.ticket_events enable row level security;

-- SECURITY DEFINER évite une récursion RLS lors de la lecture des profils.
create function public.is_active_user() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and active);
$$;
create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and active and role = 'admin');
$$;
revoke all on function public.is_active_user() from public, anon;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_active_user(), public.is_admin() to authenticated;

create policy profiles_read on public.profiles for select to authenticated using ((select public.is_active_user()));
create policy categories_read on public.categories for select to authenticated using ((select public.is_active_user()));
create policy aliases_read on public.monitored_aliases for select to authenticated using ((select public.is_active_user()));
create policy tickets_read on public.tickets for select to authenticated using ((select public.is_active_user()));
create policy messages_read on public.ticket_messages for select to authenticated using ((select public.is_active_user()));
create policy events_read on public.ticket_events for select to authenticated using ((select public.is_active_user()));

grant select on public.profiles, public.categories, public.monitored_aliases, public.tickets, public.ticket_messages, public.ticket_events to authenticated;
revoke insert, update, delete on public.profiles, public.categories, public.monitored_aliases, public.tickets, public.ticket_messages, public.ticket_events from anon, authenticated;

-- Attribution : administrateur vers tout utilisateur actif, collaborateur vers
-- lui-même uniquement si non attribué. Le verrou évite deux prises simultanées.
create function public.assign_ticket(p_ticket_id uuid, p_assignee_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.tickets%rowtype; actor uuid := auth.uid();
begin
  if not public.is_active_user() then raise exception 'Accès refusé'; end if;
  select * into t from public.tickets where id = p_ticket_id for update;
  if not found then raise exception 'Ticket introuvable'; end if;
  if not public.is_admin() and not (t.assignee_id is null and p_assignee_id = actor) then
    raise exception 'Attribution non autorisée';
  end if;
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

create function public.update_ticket_details(p_ticket_id uuid, p_status public.ticket_status, p_priority public.ticket_priority, p_category_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.tickets%rowtype; actor uuid := auth.uid();
begin
  if not public.is_active_user() then raise exception 'Accès refusé'; end if;
  select * into t from public.tickets where id = p_ticket_id for update;
  if not found then raise exception 'Ticket introuvable'; end if;
  if not public.is_admin() and t.assignee_id is distinct from actor then raise exception 'Modification non autorisée'; end if;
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

create function public.add_internal_note(p_ticket_id uuid, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t public.tickets%rowtype; actor uuid := auth.uid(); message_id uuid;
begin
  if not public.is_active_user() then raise exception 'Accès refusé'; end if;
  select * into t from public.tickets where id = p_ticket_id for update;
  if not found then raise exception 'Ticket introuvable'; end if;
  if not public.is_admin() and t.assignee_id is distinct from actor then raise exception 'Commentaire non autorisé'; end if;
  if p_body is null or length(trim(p_body)) = 0 or length(p_body) > 20000 then raise exception 'Note invalide'; end if;
  insert into public.ticket_messages(ticket_id, kind, body, author_id) values (p_ticket_id, 'internal_note', trim(p_body), actor) returning id into message_id;
  insert into public.ticket_events(ticket_id, actor_id, event_type, new_value) values (p_ticket_id, actor, 'internal_note', message_id::text);
  update public.tickets set updated_at = now() where id = p_ticket_id;
  return message_id;
end; $$;
revoke all on function public.assign_ticket(uuid, uuid), public.update_ticket_details(uuid, public.ticket_status, public.ticket_priority, bigint), public.add_internal_note(uuid, text) from public, anon;
grant execute on function public.assign_ticket(uuid, uuid), public.update_ticket_details(uuid, public.ticket_status, public.ticket_priority, bigint), public.add_internal_note(uuid, text) to authenticated;
