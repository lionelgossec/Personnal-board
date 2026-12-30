-- Une tâche, un rendez-vous ou une fiche de la maison peut concerner plusieurs personnes.
-- `assignee_id` reste la première (vide = « Nous deux ») ; `also_ids` contient les suivantes.
-- Rien à convertir : l'existant garde sa personne, et la liste des suivantes est vide.

alter table public.tasks add column also_ids uuid[] not null default '{}';
alter table public.events add column also_ids uuid[] not null default '{}';
alter table public.home_items add column also_ids uuid[] not null default '{}';

grant insert (also_ids), update (also_ids) on public.tasks, public.events, public.home_items to authenticated;

-- Un tableau n'a pas de clé étrangère : on ne garde que des personnes du foyer, une fois chacune.
create function private.keep_people() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.assignee_id is null then
    new.also_ids := '{}';
  elsif new.also_ids is distinct from '{}' then
    new.also_ids := array(
      select m.id from public.members m
      where m.household_id = new.household_id and m.role <> 'kiosk'
        and m.id = any (new.also_ids) and m.id <> new.assignee_id
      order by array_position(new.also_ids, m.id));
  end if;
  return new;
end $$;
create trigger tasks_keep_people before insert or update of assignee_id, also_ids on public.tasks
  for each row execute function private.keep_people();
create trigger events_keep_people before insert or update of assignee_id, also_ids on public.events
  for each row execute function private.keep_people();
create trigger home_items_keep_people before insert or update of assignee_id, also_ids on public.home_items
  for each row execute function private.keep_people();

-- Une personne quitte le foyer : les autres gardent ce qu'elles partageaient avec elle.
create function private.leave_people() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  kind text;
begin
  foreach kind in array array['tasks', 'events', 'home_items'] loop
    execute format('update public.%I set assignee_id = also_ids[1], also_ids = also_ids[2:]
      where household_id = $1 and assignee_id = $2 and also_ids <> ''{}''', kind) using old.household_id, old.id;
    execute format('update public.%I set also_ids = array_remove(also_ids, $2)
      where household_id = $1 and $2 = any (also_ids)', kind) using old.household_id, old.id;
  end loop;
  return old;
end $$;
create trigger members_leave_people before delete on public.members
  for each row execute function private.leave_people();

-- ----------------------------------------------------------------- Rappels

-- Le prénom des personnes sans compte suit le titre, sauf s'il y est déjà.
create function private.title_for(title text, people uuid[]) returns text
language sql stable set search_path = '' as $$
  select coalesce((select title || ' (' || string_agg(m.display_name, ', ' order by array_position(people, m.id)) || ')'
    from public.members m
    where m.id = any (people) and m.role = 'person'
      and position(lower(m.display_name) in lower(title)) = 0), title)
$$;

-- « Nous deux » : tous les adultes. Sinon les adultes choisis ; s'il n'y en a aucun, tous.
create function private.is_reminded(member public.members, people uuid[]) returns boolean
language sql stable set search_path = '' as $$
  select member.role in ('owner', 'adult') and (member.id = any (people)
    or not exists (select 1 from public.members p where p.id = any (people) and p.role in ('owner', 'adult')))
$$;

create or replace function public.claim_due_reminders()
returns table (task_id uuid, title text, member_id uuid, subscription_id uuid,
  endpoint text, p256dh text, auth text)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with due as materialized (select * from private.due_reminders()),
  claimed_tasks as (
    update public.tasks t set reminded_for = r.due_at from due r
    where t.id = r.task_id and t.reminded_for is distinct from r.due_at
    returning t.id, t.title, t.household_id, t.assignee_id || t.also_ids as people
  ),
  claimed_items as (
    update public.home_items i set reminded_for = r.due_at from due r
    where i.id = r.task_id and i.reminded_for is distinct from r.due_at
    returning i.id, i.title, i.household_id, i.assignee_id || i.also_ids as people
  )
  select c.id, private.title_for(c.title, c.people), m.id, s.id, s.endpoint, s.p256dh, s.auth
  from (select * from claimed_tasks union all select * from claimed_items) c
  join public.members m on m.household_id = c.household_id and private.is_reminded(m, c.people)
  join public.push_subscriptions s on s.member_id = m.id;
end $$;

create or replace function public.claim_event_reminders()
returns table (event_id uuid, title text, start_time time, is_today boolean, member_id uuid,
  subscription_id uuid, endpoint text, p256dh text, auth text)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with claimed as (
    update public.events e set reminded_for = r.due_at
    from private.due_event_reminders() r
    where e.id = r.event_id and e.reminded_for is distinct from r.due_at
    returning e.id, e.title, e.start_time, r.day, e.household_id, e.assignee_id || e.also_ids as people
  )
  select c.id, private.title_for(c.title, c.people), c.start_time,
    c.day = (now() at time zone h.timezone)::date, m.id, s.id, s.endpoint, s.p256dh, s.auth
  from claimed c
  join public.households h on h.id = c.household_id
  join public.members m on m.household_id = c.household_id and private.is_reminded(m, c.people)
  join public.push_subscriptions s on s.member_id = m.id;
end $$;

drop function private.title_for(text, uuid);
drop function private.is_reminded(public.members, uuid);

-- -------------------------------------------------------------- Sauvegarde

-- L'export prend toutes les colonnes. La restauration d'avant garde son rôle ; celle-ci ajoute les personnes suivantes.
alter function public.restore_backup(jsonb) rename to restore_backup_travail;
alter function public.restore_backup_travail(jsonb) set schema private;

create function public.restore_backup(backup jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  household uuid := private.my_household_id();
  -- Contrôle le rôle et le fichier avant tout.
  result jsonb := private.restore_backup_travail(backup);
  kind text;
begin
  foreach kind in array array['tasks', 'events', 'home_items'] loop
    continue when jsonb_typeof(backup -> kind) is distinct from 'array';
    -- Comme pour la première personne : par identifiant, sinon par prénom.
    execute format('update public.%I t set also_ids = array(
        select coalesce(
          (select m.id from public.members m where m.household_id = $1 and m.id = p.id::uuid),
          (select m.id from public.members m
            join jsonb_array_elements($2 -> ''members'') b on b ->> ''display_name'' = m.display_name
            where m.household_id = $1 and b ->> ''id'' = p.id limit 1))
        from jsonb_array_elements_text(coalesce(r -> ''also_ids'', ''[]'')) with ordinality p(id, place)
        order by p.place)
      from jsonb_array_elements($2 -> %L) r
      where t.id = (r ->> ''id'')::uuid and t.household_id = $1', kind, kind) using household, backup;
  end loop;
  return result;
end $$;

revoke execute on function private.keep_people(), private.leave_people(), private.title_for(text, uuid[]),
  private.is_reminded(public.members, uuid[]), private.restore_backup_travail(jsonb), public.restore_backup(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.restore_backup(jsonb) to authenticated;
