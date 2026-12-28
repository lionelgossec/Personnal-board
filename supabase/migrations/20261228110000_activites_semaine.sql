-- Rendez-vous de chaque semaine, avec pause possible pendant les vacances scolaires.
-- Une activité reste une seule ligne : ses dates sont calculées, dans l'application et ici.

alter table public.events
  add column repeat text not null default 'none' check (repeat in ('none', 'weekly')),
  add column repeat_until date check (repeat_until >= starts_on),
  add column skip_holidays boolean not null default false,
  -- Séances retirées une par une.
  add column skipped_on date[] not null default '{}';
grant insert (repeat, repeat_until, skip_holidays) on public.events to authenticated;
grant update (repeat, repeat_until, skip_holidays, skipped_on) on public.events to authenticated;

alter table public.households add column school_zone text check (school_zone in ('A', 'B', 'C'));

-- Premier et dernier jour sans classe. Source : calendrier officiel, data.education.gouv.fr
-- (fr-en-calendrier-scolaire). L'été 2028 sera ajouté quand sa fin sera publiée.
create table public.school_holidays (
  zone text not null check (zone in ('A', 'B', 'C')),
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  primary key (zone, starts_on)
);
insert into public.school_holidays (zone, starts_on, ends_on) values
  ('A', '2026-10-17', '2026-11-01'), ('A', '2026-12-19', '2027-01-03'), ('A', '2027-02-13', '2027-02-28'),
  ('A', '2027-04-10', '2027-04-25'), ('A', '2027-05-07', '2027-05-07'), ('A', '2027-07-03', '2027-09-01'),
  ('A', '2027-10-23', '2027-11-07'), ('A', '2027-12-18', '2028-01-02'), ('A', '2028-02-19', '2028-03-05'),
  ('A', '2028-04-22', '2028-05-08'), ('A', '2028-05-25', '2028-05-28'), ('B', '2026-10-17', '2026-11-01'),
  ('B', '2026-12-19', '2027-01-03'), ('B', '2027-02-20', '2027-03-07'), ('B', '2027-04-17', '2027-05-02'),
  ('B', '2027-05-07', '2027-05-07'), ('B', '2027-07-03', '2027-09-01'), ('B', '2027-10-23', '2027-11-07'),
  ('B', '2027-12-18', '2028-01-02'), ('B', '2028-02-05', '2028-02-20'), ('B', '2028-04-08', '2028-04-23'),
  ('B', '2028-05-25', '2028-05-28'), ('C', '2026-10-17', '2026-11-01'), ('C', '2026-12-19', '2027-01-03'),
  ('C', '2027-02-06', '2027-02-21'), ('C', '2027-04-03', '2027-04-18'), ('C', '2027-05-07', '2027-05-07'),
  ('C', '2027-07-03', '2027-09-01'), ('C', '2027-10-23', '2027-11-07'), ('C', '2027-12-18', '2028-01-02'),
  ('C', '2028-02-12', '2028-02-27'), ('C', '2028-04-15', '2028-05-01'), ('C', '2028-05-25', '2028-05-28');

alter table public.school_holidays enable row level security;
revoke all on public.school_holidays from public, anon, authenticated;
grant select on public.school_holidays to authenticated;
create policy "lire les vacances de sa zone" on public.school_holidays for select to authenticated
  using (zone = (select h.school_zone from public.households h where h.id = private.my_household_id()));

-- Même règle que `eventsOn` dans l'application.
create function private.occurs_on(e public.events, day date) returns boolean
language sql stable set search_path = '' as $$
  select case when e.repeat = 'none' then day = e.starts_on
    else day >= e.starts_on and (day - e.starts_on) % 7 = 0
      and (e.repeat_until is null or day <= e.repeat_until)
      and day <> all (e.skipped_on)
      and not (e.skip_holidays and exists (
        select 1 from public.school_holidays s join public.households h on h.school_zone = s.zone
        where h.id = e.household_id and day between s.starts_on and s.ends_on))
  end
$$;

drop function private.due_event_reminders();
create function private.due_event_reminders() returns table (event_id uuid, due_at timestamptz, day date)
language sql stable set search_path = '' as $$
  select e.id, d.due_at, o.day
  from public.events e
  join public.households h on h.id = e.household_id
  -- Évite de calculer sur tout l'historique.
  cross join lateral (
    select current_date + n as day from generate_series(-2, 2) n
    where private.occurs_on(e, current_date + n)
  ) o
  -- La veille à 18 h, ou une heure avant (8 h s'il dure toute la journée).
  cross join lateral (
    select (case
      when e.reminder = 'eve' then o.day - 1 + time '18:00'
      when e.start_time is null then o.day + time '08:00'
      else o.day + e.start_time - interval '1 hour'
    end) at time zone h.timezone as due_at
  ) d
  where e.reminder <> 'none' and e.deleted_at is null
    and d.due_at <= now() and d.due_at > now() - interval '50 minutes'
    and d.due_at >= e.due_set_at
    and e.reminded_for is distinct from d.due_at
$$;
revoke execute on function private.occurs_on(public.events, date), private.due_event_reminders()
  from public, anon, authenticated, service_role;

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
    returning e.id, e.title, e.start_time, r.day, e.household_id, e.assignee_id
  )
  select c.id, private.title_for(c.title, c.assignee_id), c.start_time,
    c.day = (now() at time zone h.timezone)::date, m.id, s.id, s.endpoint, s.p256dh, s.auth
  from claimed c
  join public.households h on h.id = c.household_id
  join public.members m on m.household_id = c.household_id and private.is_reminded(m, c.assignee_id)
  join public.push_subscriptions s on s.member_id = m.id;
end $$;

create or replace function public.restore_backup(backup jsonb) returns jsonb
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
         repeat, repeat_until, skip_holidays, skipped_on,
         due_set_at, reminded_for, created_at, deleted_at)
      select r.id, household, r.title,
        coalesce(
          (select m.id from public.members m where m.household_id = household and m.id = r.assignee_id),
          (select m.id from public.members m
            join jsonb_array_elements(backup -> 'members') b on b ->> 'display_name' = m.display_name
            where m.household_id = household and (b ->> 'id')::uuid = r.assignee_id limit 1)),
        r.starts_on, r.start_time, r.end_time, r.reminder,
        -- Absents d'une sauvegarde antérieure à la répétition.
        coalesce(r.repeat, 'none'), r.repeat_until, coalesce(r.skip_holidays, false), coalesce(r.skipped_on, '{}'),
        now(), r.reminded_for, r.created_at, r.deleted_at
      from jsonb_populate_recordset(null::public.events, backup -> 'events') r
      on conflict (id) do update set title = excluded.title, assignee_id = excluded.assignee_id,
        starts_on = excluded.starts_on, start_time = excluded.start_time, end_time = excluded.end_time,
        repeat = excluded.repeat, repeat_until = excluded.repeat_until,
        skip_holidays = excluded.skip_holidays, skipped_on = excluded.skipped_on,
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
