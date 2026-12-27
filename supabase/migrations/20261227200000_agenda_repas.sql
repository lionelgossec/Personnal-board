-- Lot 2 : agenda, recettes, repas du soir. N'ajoute que des tables : courses et tâches ne changent pas.

-- ---------------------------------------------------------------- Tables

create table public.events (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null default private.my_household_id()
    references public.households (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  -- Vide = « Nous deux ».
  assignee_id uuid,
  starts_on date not null,
  -- Sans heure de début : toute la journée.
  start_time time,
  end_time time,
  reminder text not null default 'none' check (reminder in ('none', 'hour', 'eve')),
  due_set_at timestamptz not null default now(),
  reminded_for timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (household_id, assignee_id)
    references public.members (household_id, id) on delete set null (assignee_id),
  check (end_time is null or start_time is not null)
);
create index events_household on public.events (household_id, starts_on);
create index events_assignee on public.events (household_id, assignee_id);

create table public.recipes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null default private.my_household_id()
    references public.households (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  -- Un ingrédient par ligne, par exemple « 400 g pâtes ».
  ingredients text not null default '' check (char_length(ingredients) <= 4000),
  instructions text not null default '' check (char_length(instructions) <= 8000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (household_id, id)
);

-- Un repas par soir. Une ligne vide = rien de prévu.
create table public.meals (
  household_id uuid not null default private.my_household_id()
    references public.households (id) on delete cascade,
  day date not null,
  recipe_id uuid,
  -- Texte libre, ou nom de la recette au moment du choix : il reste si elle disparaît.
  label text not null default '' check (char_length(label) <= 120),
  updated_at timestamptz not null default now(),
  primary key (household_id, day),
  foreign key (household_id, recipe_id)
    references public.recipes (household_id, id) on delete set null (recipe_id)
);
create index meals_recipe on public.meals (household_id, recipe_id);

-- ------------------------------------------------- Comportement des lignes

create function private.lot2_before_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if current_user <> 'authenticated' or tg_op <> 'UPDATE' then return new; end if;
  if tg_table_name = 'events' then
    if (new.starts_on, new.start_time, new.reminder)
      is distinct from (old.starts_on, old.start_time, old.reminder) then
      new.due_set_at := now();
    end if;
  end if;
  if tg_table_name <> 'meals' then
    if new.deleted_at is not null then new.deleted_at := coalesce(old.deleted_at, now()); end if;
  end if;
  return new;
end $$;
create trigger events_before_write before insert or update on public.events
  for each row execute function private.lot2_before_write();
create trigger recipes_before_write before insert or update on public.recipes
  for each row execute function private.lot2_before_write();
create trigger meals_before_write before insert or update on public.meals
  for each row execute function private.lot2_before_write();

-- ------------------------------------------------------------ Règles d'accès

alter table public.events enable row level security;
alter table public.recipes enable row level security;
alter table public.meals enable row level security;
revoke all on public.events, public.recipes, public.meals from public, anon, authenticated;

grant select on public.events, public.recipes, public.meals to authenticated;
grant insert (id, title, assignee_id, starts_on, start_time, end_time, reminder)
  on public.events to authenticated;
grant update (title, assignee_id, starts_on, start_time, end_time, reminder, deleted_at)
  on public.events to authenticated;
grant insert (id, name, ingredients, instructions) on public.recipes to authenticated;
grant update (name, ingredients, instructions, deleted_at) on public.recipes to authenticated;
grant insert (day, recipe_id, label), update (day, recipe_id, label) on public.meals to authenticated;

-- L'accès Foyer ajoute un rendez-vous, sans rien modifier. Menus et recettes : adultes seulement.
create policy "lire l'agenda" on public.events for select to authenticated
  using (household_id = (select private.my_household_id())
    and (deleted_at is null or (select private.my_role()) <> 'kiosk'));
create policy "ajouter un rendez-vous" on public.events for insert to authenticated
  with check (household_id = (select private.my_household_id()));
create policy "modifier un rendez-vous" on public.events for update to authenticated
  using (household_id = (select private.my_household_id()) and (select private.my_role()) <> 'kiosk')
  with check (household_id = (select private.my_household_id()));

create policy "lire les recettes" on public.recipes for select to authenticated
  using (household_id = (select private.my_household_id())
    and (deleted_at is null or (select private.my_role()) <> 'kiosk'));
create policy "ajouter une recette" on public.recipes for insert to authenticated
  with check (household_id = (select private.my_household_id()) and (select private.my_role()) <> 'kiosk');
create policy "modifier une recette" on public.recipes for update to authenticated
  using (household_id = (select private.my_household_id()) and (select private.my_role()) <> 'kiosk')
  with check (household_id = (select private.my_household_id()));

create policy "lire les repas" on public.meals for select to authenticated
  using (household_id = (select private.my_household_id()));
create policy "choisir un repas" on public.meals for insert to authenticated
  with check (household_id = (select private.my_household_id()) and (select private.my_role()) <> 'kiosk');
create policy "changer un repas" on public.meals for update to authenticated
  using (household_id = (select private.my_household_id()) and (select private.my_role()) <> 'kiosk')
  with check (household_id = (select private.my_household_id()));

-- ---------------------------------------------------- Rappels de rendez-vous

create function private.due_event_reminders() returns table (event_id uuid, due_at timestamptz)
language sql stable set search_path = '' as $$
  select e.id, d.due_at
  from public.events e
  join public.households h on h.id = e.household_id
  -- La veille à 18 h, ou une heure avant (8 h s'il dure toute la journée).
  cross join lateral (
    select (case
      when e.reminder = 'eve' then e.starts_on - 1 + time '18:00'
      when e.start_time is null then e.starts_on + time '08:00'
      else e.starts_on + e.start_time - interval '1 hour'
    end) at time zone h.timezone as due_at
  ) d
  where e.reminder <> 'none' and e.deleted_at is null
    -- Évite de calculer sur tout l'historique.
    and e.starts_on between current_date - 2 and current_date + 2
    and d.due_at <= now() and d.due_at > now() - interval '50 minutes'
    and d.due_at >= e.due_set_at
    and e.reminded_for is distinct from d.due_at
$$;

create function public.claim_event_reminders()
returns table (event_id uuid, title text, start_time time, is_today boolean, member_id uuid,
  subscription_id uuid, endpoint text, p256dh text, auth text)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with claimed as (
    update public.events e set reminded_for = r.due_at
    from private.due_event_reminders() r
    where e.id = r.event_id and e.reminded_for is distinct from r.due_at
    returning e.id, e.title, e.start_time, e.starts_on, e.household_id, e.assignee_id
  )
  select c.id, c.title, c.start_time, c.starts_on = (now() at time zone h.timezone)::date,
    m.id, s.id, s.endpoint, s.p256dh, s.auth
  from claimed c
  join public.households h on h.id = c.household_id
  join public.members m on m.household_id = c.household_id
    and m.role <> 'kiosk' and (c.assignee_id is null or c.assignee_id = m.id)
  join public.push_subscriptions s on s.member_id = m.id;
end $$;

create function public.release_event_reminders(event_ids uuid[]) returns void
language sql security definer set search_path = '' as
$$ update public.events set reminded_for = null where id = any (event_ids) $$;

-- ------------------------------------------------- Corbeille et sauvegarde

create or replace function private.purge_trash() returns void
language sql set search_path = '' as $$
  delete from public.shopping_items where deleted_at < now() - interval '30 days';
  delete from public.tasks where deleted_at < now() - interval '30 days';
  delete from public.events where deleted_at < now() - interval '30 days';
  delete from public.recipes where deleted_at < now() - interval '30 days';
  delete from public.invitations where coalesce(used_at, expires_at) < now() - interval '30 days';
$$;

create or replace function public.export_backup() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'version', 1,
    'exported_at', now(),
    'public_key', h.backup_public_key,
    'household', jsonb_build_object('id', h.id, 'name', h.name, 'timezone', h.timezone),
    'members', coalesce((select jsonb_agg(to_jsonb(m) - 'user_id' order by m.created_at)
      from public.members m where m.household_id = h.id), '[]'),
    'shopping_items', coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at)
      from public.shopping_items s where s.household_id = h.id), '[]'),
    'tasks', coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at)
      from public.tasks t where t.household_id = h.id), '[]'),
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at)
      from public.events e where e.household_id = h.id), '[]'),
    'recipes', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at)
      from public.recipes r where r.household_id = h.id), '[]'),
    'meals', coalesce((select jsonb_agg(to_jsonb(d) order by d.day)
      from public.meals d where d.household_id = h.id), '[]')
  )
  from public.households h order by h.created_at limit 1
$$;

-- La restauration du lot 1 garde son rôle pour les courses et les tâches ; celle-ci la complète.
alter function public.restore_backup(jsonb) rename to restore_backup_lot1;
alter function public.restore_backup_lot1(jsonb) set schema private;
revoke execute on function private.restore_backup_lot1(jsonb) from public, anon, authenticated, service_role;

create function public.restore_backup(backup jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  household uuid := private.my_household_id();
  -- Contrôle le rôle et le fichier avant tout.
  result jsonb := private.restore_backup_lot1(backup);
  n int;
begin
  -- Une sauvegarde d'avant le lot 2 ne dit rien de l'agenda ni des repas : on n'y touche pas.
  if jsonb_typeof(backup -> 'events') = 'array' then
    update public.events e set deleted_at = now()
      where e.household_id = household and e.deleted_at is null
        and not exists (select 1 from jsonb_array_elements(backup -> 'events') b
          where (b ->> 'id')::uuid = e.id);
    insert into public.events as e
        (id, household_id, title, assignee_id, starts_on, start_time, end_time, reminder,
         due_set_at, reminded_for, created_at, deleted_at)
      select r.id, household, r.title,
        coalesce(
          (select m.id from public.members m where m.household_id = household and m.id = r.assignee_id),
          (select m.id from public.members m
            join jsonb_array_elements(backup -> 'members') b on b ->> 'display_name' = m.display_name
            where m.household_id = household and (b ->> 'id')::uuid = r.assignee_id limit 1)),
        r.starts_on, r.start_time, r.end_time, r.reminder, now(), r.reminded_for, r.created_at, r.deleted_at
      from jsonb_populate_recordset(null::public.events, backup -> 'events') r
      on conflict (id) do update set title = excluded.title, assignee_id = excluded.assignee_id,
        starts_on = excluded.starts_on, start_time = excluded.start_time, end_time = excluded.end_time,
        reminder = excluded.reminder, due_set_at = excluded.due_set_at,
        reminded_for = excluded.reminded_for, deleted_at = excluded.deleted_at
        where e.household_id = household;
    get diagnostics n = row_count;
    result := result || jsonb_build_object('events', n);
  end if;

  if jsonb_typeof(backup -> 'recipes') = 'array' then
    update public.recipes c set deleted_at = now()
      where c.household_id = household and c.deleted_at is null
        and not exists (select 1 from jsonb_array_elements(backup -> 'recipes') b
          where (b ->> 'id')::uuid = c.id);
    insert into public.recipes as c
        (id, household_id, name, ingredients, instructions, created_at, deleted_at)
      select r.id, household, r.name, r.ingredients, r.instructions, r.created_at, r.deleted_at
      from jsonb_populate_recordset(null::public.recipes, backup -> 'recipes') r
      on conflict (id) do update set name = excluded.name, ingredients = excluded.ingredients,
        instructions = excluded.instructions, deleted_at = excluded.deleted_at
        where c.household_id = household;
    get diagnostics n = row_count;
    result := result || jsonb_build_object('recipes', n);
  end if;

  -- Les repas n'ont pas de corbeille : les soirs choisis depuis la sauvegarde restent.
  if jsonb_typeof(backup -> 'meals') = 'array' then
    insert into public.meals as d (household_id, day, recipe_id, label)
      select household, r.day,
        (select c.id from public.recipes c where c.household_id = household and c.id = r.recipe_id),
        r.label
      from jsonb_populate_recordset(null::public.meals, backup -> 'meals') r
      on conflict (household_id, day) do update set recipe_id = excluded.recipe_id, label = excluded.label;
    get diagnostics n = row_count;
    result := result || jsonb_build_object('meals', n);
  end if;
  return result;
end $$;

-- --------------------------------------------- Qui peut appeler quoi

revoke execute on function private.lot2_before_write(), private.due_event_reminders()
  from public, anon, authenticated, service_role;
revoke execute on function public.claim_event_reminders(), public.release_event_reminders(uuid[]),
  public.restore_backup(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.claim_event_reminders(), public.release_event_reminders(uuid[])
  to service_role;
grant execute on function public.restore_backup(jsonb) to authenticated;
