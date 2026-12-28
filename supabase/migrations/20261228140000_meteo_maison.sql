-- Lot 3 : maison (échéances, historique) et lieux de la météo. Les prévisions, elles,
-- ne passent pas par la base : l'application les demande directement à Open-Meteo.

-- ---------------------------------------------------------------- Tables

create table public.home_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null default private.my_household_id()
    references public.households (id) on delete cascade,
  category text not null check (category in ('upkeep', 'pool', 'garden', 'works', 'equipment')),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  notes text not null default '' check (char_length(notes) <= 2000),
  -- Vide = « Nous deux ».
  assignee_id uuid,
  due_on date,
  -- Vide = une seule fois.
  every_months smallint check (every_months in (1, 3, 6, 12)),
  -- Travaux seulement.
  progress text not null default 'idea' check (progress in ('idea', 'doing', 'done')),
  -- Équipements seulement.
  warranty_until date,
  due_set_at timestamptz not null default now(),
  reminded_for timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (household_id, id),
  foreign key (household_id, assignee_id)
    references public.members (household_id, id) on delete set null (assignee_id),
  check (every_months is null or due_on is not null)
);
create index home_items_assignee on public.home_items (household_id, assignee_id);

-- Une ligne par « C'est fait ».
create table public.home_logs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  item_id uuid not null,
  done_on date not null,
  note text not null default '' check (char_length(note) <= 300),
  -- Échéance à rétablir si on annule.
  previous_due_on date,
  created_at timestamptz not null default now(),
  foreign key (household_id, item_id)
    references public.home_items (household_id, id) on delete cascade
);
create index home_logs_item on public.home_logs (household_id, item_id, created_at desc);

create table public.weather_places (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null default private.my_household_id()
    references public.households (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  -- Le dernier choisi pour l'accueil ; sinon, le premier ajouté.
  pinned_at timestamptz,
  created_at timestamptz not null default now()
);
create index weather_places_household on public.weather_places (household_id);

-- ------------------------------------------------- Comportement des lignes

create function private.home_items_before_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if current_user <> 'authenticated' or tg_op <> 'UPDATE' then return new; end if;
  if new.due_on is distinct from old.due_on then new.due_set_at := now(); end if;
  if new.deleted_at is not null then new.deleted_at := coalesce(old.deleted_at, now()); end if;
  return new;
end $$;
create trigger home_items_before_write before insert or update on public.home_items
  for each row execute function private.home_items_before_write();

-- « C'est fait » : garde la date et la note, puis compte la prochaine fois à partir d'aujourd'hui.
create function public.complete_home_item(item uuid, note text default '')
returns table (log_id uuid, next_due_on date)
language plpgsql security definer set search_path = '' as $$
declare
  target public.home_items;
  today date;
begin
  select * into target from public.home_items i
    where i.id = item and i.household_id = private.my_household_id() and i.deleted_at is null
    for update;
  if target.id is null then raise exception 'Cette fiche n''existe plus' using errcode = '22023'; end if;
  select (now() at time zone h.timezone)::date into today
    from public.households h where h.id = target.household_id;
  insert into public.home_logs (household_id, item_id, done_on, note, previous_due_on)
    values (target.household_id, target.id, today, btrim(complete_home_item.note), target.due_on)
    returning id into log_id;
  -- Sans répétition, « + null » donne null : plus d'échéance.
  next_due_on := (today + make_interval(months => target.every_months))::date;
  update public.home_items i set due_on = next_due_on, due_set_at = now()
    where i.id = target.id;
  return next;
end $$;

-- Pour le bouton « Annuler », affiché quelques secondes : l'historique ancien ne s'efface pas.
create function public.undo_home_log(log uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  removed public.home_logs;
begin
  delete from public.home_logs l
    where l.id = log and l.household_id = private.my_household_id()
      and l.created_at > now() - interval '10 minutes'
      and not exists (select 1 from public.home_logs n
        where n.household_id = l.household_id and n.item_id = l.item_id and n.created_at > l.created_at)
    returning * into removed;
  if removed.id is null then raise exception 'Trop tard pour annuler' using errcode = '22023'; end if;
  update public.home_items i set due_on = removed.previous_due_on, due_set_at = now()
    where i.id = removed.item_id;
end $$;

-- ------------------------------------------------------------ Règles d'accès

alter table public.home_items enable row level security;
alter table public.home_logs enable row level security;
alter table public.weather_places enable row level security;
revoke all on public.home_items, public.home_logs, public.weather_places from public, anon, authenticated;

grant select on public.home_items, public.home_logs, public.weather_places to authenticated;
grant insert (id, category, title, notes, assignee_id, due_on, every_months, progress, warranty_until)
  on public.home_items to authenticated;
grant update (category, title, notes, assignee_id, due_on, every_months, progress, warranty_until, deleted_at)
  on public.home_items to authenticated;
grant insert (id, name, latitude, longitude), update (pinned_at), delete
  on public.weather_places to authenticated;

-- L'accès Foyer ajoute une fiche et appuie sur « C'est fait », sans rien modifier d'autre.
create policy "lire la maison" on public.home_items for select to authenticated
  using (household_id = (select private.my_household_id())
    and (deleted_at is null or (select private.my_role()) <> 'kiosk'));
create policy "ajouter à la maison" on public.home_items for insert to authenticated
  with check (household_id = (select private.my_household_id()));
create policy "modifier la maison" on public.home_items for update to authenticated
  using (household_id = (select private.my_household_id()) and (select private.my_role()) <> 'kiosk')
  with check (household_id = (select private.my_household_id()));

-- L'historique ne s'écrit que par « complete_home_item ». Il suit la visibilité de sa fiche.
create policy "lire l'historique de la maison" on public.home_logs for select to authenticated
  using (household_id = (select private.my_household_id())
    and exists (select 1 from public.home_items i where i.id = item_id));

create policy "lire les lieux" on public.weather_places for select to authenticated
  using (household_id = (select private.my_household_id()));
create policy "ajouter un lieu" on public.weather_places for insert to authenticated
  with check (household_id = (select private.my_household_id()) and (select private.my_role()) <> 'kiosk');
create policy "changer le lieu de l'accueil" on public.weather_places for update to authenticated
  using (household_id = (select private.my_household_id()) and (select private.my_role()) <> 'kiosk')
  with check (household_id = (select private.my_household_id()));
create policy "retirer un lieu" on public.weather_places for delete to authenticated
  using (household_id = (select private.my_household_id()) and (select private.my_role()) <> 'kiosk');

-- --------------------------------------------------------------- Rappels
-- Une échéance de la maison se rappelle comme une tâche sans heure, à 8 h. Elle passe par les
-- mêmes fonctions que les tâches : la fonction « push » n'a pas à changer.

create or replace function private.due_reminders() returns table (task_id uuid, due_at timestamptz)
language sql stable set search_path = '' as $$
  select t.id, d.due_at
  from (
    select id, household_id, due_on, due_time, due_set_at, reminded_for from public.tasks
      where done_at is null and deleted_at is null and due_on is not null
    union all
    select id, household_id, due_on, null, due_set_at, reminded_for from public.home_items
      where deleted_at is null and due_on is not null
  ) t
  join public.households h on h.id = t.household_id
  -- Sans heure précise, le rappel part à 8 h.
  cross join lateral (
    select (t.due_on + coalesce(t.due_time, time '08:00')) at time zone h.timezone as due_at
  ) d
  where d.due_at <= now() and d.due_at > now() - interval '2 hours'
    -- Pas de rappel pour une échéance déjà passée au moment où on l'a saisie.
    and d.due_at >= t.due_set_at
    and t.reminded_for is distinct from d.due_at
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
    returning t.id, t.title, t.household_id, t.assignee_id
  ),
  claimed_items as (
    update public.home_items i set reminded_for = r.due_at from due r
    where i.id = r.task_id and i.reminded_for is distinct from r.due_at
    returning i.id, i.title, i.household_id, i.assignee_id
  )
  select c.id, private.title_for(c.title, c.assignee_id), m.id, s.id, s.endpoint, s.p256dh, s.auth
  from (select * from claimed_tasks union all select * from claimed_items) c
  join public.members m on m.household_id = c.household_id and private.is_reminded(m, c.assignee_id)
  join public.push_subscriptions s on s.member_id = m.id;
end $$;

create or replace function public.release_reminders(task_ids uuid[]) returns void
language sql security definer set search_path = '' as $$
  update public.tasks set reminded_for = null where id = any (task_ids);
  update public.home_items set reminded_for = null where id = any (task_ids);
$$;

-- ------------------------------------------------- Corbeille et sauvegarde

create or replace function private.purge_trash() returns void
language sql set search_path = '' as $$
  delete from public.shopping_items where deleted_at < now() - interval '30 days';
  delete from public.tasks where deleted_at < now() - interval '30 days';
  delete from public.events where deleted_at < now() - interval '30 days';
  delete from public.recipes where deleted_at < now() - interval '30 days';
  delete from public.home_items where deleted_at < now() - interval '30 days';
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
      from public.meals d where d.household_id = h.id), '[]'),
    'home_items', coalesce((select jsonb_agg(to_jsonb(i) order by i.created_at)
      from public.home_items i where i.household_id = h.id), '[]'),
    'home_logs', coalesce((select jsonb_agg(to_jsonb(l) order by l.created_at)
      from public.home_logs l where l.household_id = h.id), '[]'),
    'weather_places', coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at)
      from public.weather_places p where p.household_id = h.id), '[]')
  )
  from public.households h order by h.created_at limit 1
$$;

-- La restauration des lots 1 et 2 garde son rôle ; celle-ci la complète.
alter function public.restore_backup(jsonb) rename to restore_backup_lot2;
alter function public.restore_backup_lot2(jsonb) set schema private;

create function public.restore_backup(backup jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  household uuid := private.my_household_id();
  -- Contrôle le rôle et le fichier avant tout.
  result jsonb := private.restore_backup_lot2(backup);
  n int;
begin
  -- Une sauvegarde d'avant le lot 3 ne dit rien de la maison : on n'y touche pas.
  if jsonb_typeof(backup -> 'home_items') = 'array' then
    update public.home_items i set deleted_at = now()
      where i.household_id = household and i.deleted_at is null
        and not exists (select 1 from jsonb_array_elements(backup -> 'home_items') b
          where (b ->> 'id')::uuid = i.id);
    insert into public.home_items as i
        (id, household_id, category, title, notes, assignee_id, due_on, every_months, progress,
         warranty_until, due_set_at, reminded_for, created_at, deleted_at)
      select r.id, household, r.category, r.title, r.notes,
        coalesce(
          (select m.id from public.members m where m.household_id = household and m.id = r.assignee_id),
          (select m.id from public.members m
            join jsonb_array_elements(backup -> 'members') b on b ->> 'display_name' = m.display_name
            where m.household_id = household and (b ->> 'id')::uuid = r.assignee_id limit 1)),
        r.due_on, r.every_months, r.progress, r.warranty_until, now(), r.reminded_for, r.created_at, r.deleted_at
      from jsonb_populate_recordset(null::public.home_items, backup -> 'home_items') r
      on conflict (id) do update set category = excluded.category, title = excluded.title,
        notes = excluded.notes, assignee_id = excluded.assignee_id, due_on = excluded.due_on,
        every_months = excluded.every_months, progress = excluded.progress,
        warranty_until = excluded.warranty_until, due_set_at = excluded.due_set_at,
        reminded_for = excluded.reminded_for, deleted_at = excluded.deleted_at
        where i.household_id = household;
    get diagnostics n = row_count;
    result := result || jsonb_build_object('home_items', n);

    -- L'historique n'a pas de corbeille : ce qui a été fait depuis la sauvegarde reste noté.
    insert into public.home_logs (id, household_id, item_id, done_on, note, previous_due_on, created_at)
      select r.id, household, r.item_id, r.done_on, r.note, r.previous_due_on, r.created_at
      from jsonb_populate_recordset(null::public.home_logs, backup -> 'home_logs') r
      where exists (select 1 from public.home_items i where i.household_id = household and i.id = r.item_id)
      on conflict (id) do nothing;
  end if;

  if jsonb_typeof(backup -> 'weather_places') = 'array' then
    insert into public.weather_places as p (id, household_id, name, latitude, longitude, pinned_at, created_at)
      select r.id, household, r.name, r.latitude, r.longitude, r.pinned_at, r.created_at
      from jsonb_populate_recordset(null::public.weather_places, backup -> 'weather_places') r
      on conflict (id) do update set pinned_at = excluded.pinned_at where p.household_id = household;
  end if;
  return result;
end $$;

-- --------------------------------------------- Qui peut appeler quoi

revoke execute on function private.home_items_before_write(), private.restore_backup_lot2(jsonb)
  from public, anon, authenticated, service_role;
revoke execute on function public.complete_home_item(uuid, text), public.undo_home_log(uuid),
  public.restore_backup(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.complete_home_item(uuid, text), public.undo_home_log(uuid),
  public.restore_backup(jsonb) to authenticated;
