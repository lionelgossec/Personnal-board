-- Installation complète du lot 1, téléchargée puis exécutée par une courte commande collée dans l'éditeur SQL de Supabase.
-- Lot 1 : foyer, membres, invitations, courses, tâches, rappels, corbeille, sauvegarde.
-- Règle d'or : la base décide des droits. L'interface ne fait que les refléter.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------- Tables

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  timezone text not null default 'Europe/Paris',
  backup_public_key text check (backup_public_key ~ '^age1[0-9a-z]{58}$'),
  last_backup_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  user_id uuid not null unique references auth.users (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 30),
  role text not null check (role in ('owner', 'adult', 'kiosk')),
  created_at timestamptz not null default now(),
  unique (household_id, id)
);
create unique index members_one_owner on public.members (household_id) where role = 'owner';

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 30),
  role text not null check (role in ('owner', 'adult', 'kiosk')),
  code_hash bytea not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index invitations_household on public.invitations (household_id);

-- Le foyer, le membre et le rôle de la personne connectée. « security definer »
-- évite que les règles d'accès de « members » ne s'appellent elles-mêmes.
create function private.my_household_id() returns uuid
language sql stable security definer set search_path = '' as
$$ select household_id from public.members where user_id = auth.uid() $$;

create function private.my_member_id() returns uuid
language sql stable security definer set search_path = '' as
$$ select id from public.members where user_id = auth.uid() $$;

create function private.my_role() returns text
language sql stable security definer set search_path = '' as
$$ select role from public.members where user_id = auth.uid() $$;

create table public.shopping_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null default private.my_household_id()
    references public.households (id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  quantity text not null default '' check (char_length(quantity) <= 40),
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index shopping_items_household on public.shopping_items (household_id);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null default private.my_household_id()
    references public.households (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  notes text not null default '' check (char_length(notes) <= 2000),
  -- Vide = « Nous deux ».
  assignee_id uuid,
  priority text not null default 'normal' check (priority in ('normal', 'high')),
  due_on date,
  due_time time,
  repeat text not null default 'none'
    check (repeat in ('none', 'daily', 'weekly', 'monthly', 'yearly')),
  -- Jour du mois d'origine : une tâche du 31 revient au 31 après février.
  repeat_day smallint,
  done_at timestamptz,
  -- Tâche répétée : date de la dernière fois, et échéance à rétablir si on annule.
  last_done_at timestamptz,
  previous_due_on date,
  due_set_at timestamptz not null default now(),
  reminded_for timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (household_id, assignee_id)
    references public.members (household_id, id) on delete set null (assignee_id),
  check (repeat = 'none' or due_on is not null),
  check (due_time is null or due_on is not null)
);
create index tasks_household on public.tasks (household_id);
create index tasks_assignee on public.tasks (household_id, assignee_id);

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index push_subscriptions_member on public.push_subscriptions (member_id);

-- Secrets produits par le serveur lui-même. Aucun rôle de l'API n'y a accès.
create table private.secrets (
  name text primary key,
  value text not null
);
alter table private.secrets enable row level security;
revoke all on private.secrets from public, anon, authenticated, service_role;
insert into private.secrets values
  ('cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

-- ------------------------------------------------- Comportement des lignes

create function private.next_due(due date, repeat text, day smallint, today date)
returns date language plpgsql immutable set search_path = '' as $$
declare
  upcoming date := due;
  step int := case repeat when 'monthly' then 1 when 'yearly' then 12 end;
  month_start date;
  n int := 0;
begin
  if repeat = 'none' then return due; end if;
  if repeat in ('daily', 'weekly') then
    step := case repeat when 'daily' then 1 else 7 end;
    return due + step * (greatest(0, (greatest(today, due) - due)) / step + 1);
  end if;
  while upcoming <= greatest(due, today) loop
    n := n + 1;
    month_start := (date_trunc('month', due::timestamp) + make_interval(months => n * step))::date;
    upcoming := month_start + least(
      coalesce(day, extract(day from due)::int),
      extract(day from month_start + interval '1 month' - interval '1 day')::int
    ) - 1;
  end loop;
  return upcoming;
end $$;

create function private.shopping_items_before_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  -- Les réparations et restaurations côté serveur gardent les valeurs fournies.
  if current_user <> 'authenticated' then return new; end if;
  if tg_op = 'UPDATE' then
    if private.my_role() = 'kiosk'
      and to_jsonb(new) - array['done_at', 'updated_at']
        is distinct from to_jsonb(old) - array['done_at', 'updated_at'] then
      raise exception 'L''accès Foyer peut seulement cocher et ajouter' using errcode = '42501';
    end if;
    if new.done_at is not null then new.done_at := coalesce(old.done_at, now()); end if;
    if new.deleted_at is not null then new.deleted_at := coalesce(old.deleted_at, now()); end if;
  end if;
  return new;
end $$;
create trigger shopping_items_before_write before insert or update on public.shopping_items
  for each row execute function private.shopping_items_before_write();

create function private.tasks_before_write() returns trigger
language plpgsql set search_path = '' as $$
declare
  today date;
begin
  new.updated_at := now();
  if current_user <> 'authenticated' then return new; end if;

  if tg_op = 'INSERT' then
    new.repeat_day := extract(day from new.due_on);
    return new;
  end if;

  if private.my_role() = 'kiosk'
    and to_jsonb(new) - array['done_at', 'last_done_at', 'updated_at']
      is distinct from to_jsonb(old) - array['done_at', 'last_done_at', 'updated_at'] then
    raise exception 'L''accès Foyer peut seulement cocher et ajouter' using errcode = '42501';
  end if;

  if (new.due_on, new.due_time, new.repeat) is distinct from (old.due_on, old.due_time, old.repeat) then
    new.repeat_day := extract(day from new.due_on);
    new.due_set_at := now();
    new.last_done_at := null;
    new.previous_due_on := null;
  elsif old.last_done_at is not null and new.last_done_at is null and new.done_at is null then
    -- Annuler la dernière fois : l'échéance précédente revient.
    new.due_on := coalesce(old.previous_due_on, old.due_on);
    new.previous_due_on := null;
  else
    new.last_done_at := old.last_done_at;
  end if;

  if new.done_at is not null then
    if new.repeat = 'none' then
      new.done_at := coalesce(old.done_at, now());
    else
      -- Une tâche répétée ne se termine pas : elle passe à la prochaine date.
      select (now() at time zone h.timezone)::date into today
        from public.households h where h.id = new.household_id;
      new.done_at := null;
      new.last_done_at := now();
      new.previous_due_on := new.due_on;
      new.due_on := private.next_due(new.due_on, new.repeat, new.repeat_day, today);
      new.due_set_at := now();
    end if;
  end if;
  if new.deleted_at is not null then new.deleted_at := coalesce(old.deleted_at, now()); end if;
  return new;
end $$;
create trigger tasks_before_write before insert or update on public.tasks
  for each row execute function private.tasks_before_write();

-- ------------------------------------------------------------ Règles d'accès

alter table public.households enable row level security;
alter table public.members enable row level security;
alter table public.invitations enable row level security;
alter table public.shopping_items enable row level security;
alter table public.tasks enable row level security;
alter table public.push_subscriptions enable row level security;

revoke all on public.households, public.members, public.invitations, public.shopping_items,
  public.tasks, public.push_subscriptions from public, anon, authenticated;

grant select on public.households, public.members, public.shopping_items, public.tasks to authenticated;
grant update (display_name) on public.members to authenticated;
grant select (id, household_id, display_name, role, expires_at, used_at, created_at), delete
  on public.invitations to authenticated;
grant insert (id, label, quantity) on public.shopping_items to authenticated;
grant update (label, quantity, done_at, deleted_at) on public.shopping_items to authenticated;
grant insert (id, title, notes, assignee_id, priority, due_on, due_time, repeat)
  on public.tasks to authenticated;
grant update (title, notes, assignee_id, priority, due_on, due_time, repeat, done_at, last_done_at, deleted_at)
  on public.tasks to authenticated;

create policy "voir son foyer" on public.households for select to authenticated
  using (id = (select private.my_household_id()));

create policy "voir les membres de son foyer" on public.members for select to authenticated
  using (household_id = (select private.my_household_id()));
create policy "changer un prénom" on public.members for update to authenticated
  using (household_id = (select private.my_household_id())
    and ((select private.my_role()) = 'owner'
      or (user_id = (select auth.uid()) and role = 'adult')))
  with check (household_id = (select private.my_household_id()));

create policy "voir ses invitations" on public.invitations for select to authenticated
  using (household_id = (select private.my_household_id()) and (select private.my_role()) = 'owner');
create policy "annuler une invitation" on public.invitations for delete to authenticated
  using (household_id = (select private.my_household_id()) and (select private.my_role()) = 'owner');

-- La corbeille est réservée aux adultes. Personne ne supprime définitivement : la purge s'en charge.
create policy "lire les courses" on public.shopping_items for select to authenticated
  using (household_id = (select private.my_household_id())
    and (deleted_at is null or (select private.my_role()) <> 'kiosk'));
create policy "ajouter aux courses" on public.shopping_items for insert to authenticated
  with check (household_id = (select private.my_household_id()));
create policy "modifier les courses" on public.shopping_items for update to authenticated
  using (household_id = (select private.my_household_id()))
  with check (household_id = (select private.my_household_id()));

create policy "lire les tâches" on public.tasks for select to authenticated
  using (household_id = (select private.my_household_id())
    and (deleted_at is null or (select private.my_role()) <> 'kiosk'));
create policy "ajouter une tâche" on public.tasks for insert to authenticated
  with check (household_id = (select private.my_household_id()));
create policy "modifier une tâche" on public.tasks for update to authenticated
  using (household_id = (select private.my_household_id()))
  with check (household_id = (select private.my_household_id()));

-- « push_subscriptions » : aucune règle, donc aucun accès direct. Tout passe par les fonctions.

-- ----------------------------------------------- Invitations et membres

create function private.hash_code(code text) returns bytea
language sql immutable set search_path = '' as
$$ select sha256(convert_to(regexp_replace(upper(code), '[^A-Z0-9]', '', 'g'), 'UTF8')) $$;

create function private.new_invitation(household uuid, name text, invited_role text)
returns text language plpgsql set search_path = '' as $$
declare
  -- 32 signes, sans I, L, O ni U pour éviter les confusions à la saisie.
  alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  -- Octets entièrement aléatoires de l'UUID (6 et 8 portent la version).
  picks constant int[] := array[0, 1, 2, 3, 4, 5, 9, 10, 11, 12];
  random bytea := uuid_send(gen_random_uuid());
  code text := '';
  i int;
begin
  foreach i in array picks loop
    code := code || substr(alphabet, (get_byte(random, i) & 31) + 1, 1);
  end loop;
  insert into public.invitations (household_id, display_name, role, code_hash, expires_at)
    values (household, btrim(name), invited_role, private.hash_code(code), now() + interval '48 hours');
  return substr(code, 1, 5) || '-' || substr(code, 6);
end $$;

-- À lancer une seule fois, depuis l'administration de la base, pour créer le foyer.
create function private.bootstrap_household(household_name text, owner_name text)
returns text language plpgsql set search_path = '' as $$
declare
  household uuid;
begin
  insert into public.households (name) values (household_name) returning id into household;
  return private.new_invitation(household, owner_name, 'owner');
end $$;

create function public.create_invitation(name text, invited_role text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if private.my_role() is distinct from 'owner' then
    raise exception 'Seul le responsable du foyer peut inviter' using errcode = '42501';
  end if;
  if invited_role not in ('adult', 'kiosk') then
    raise exception 'Rôle inconnu' using errcode = '22023';
  end if;
  return private.new_invitation(private.my_household_id(), name, invited_role);
end $$;

create function public.peek_invitation(code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('display_name', display_name, 'role', role)
  from public.invitations
  where code_hash = private.hash_code(code) and used_at is null and expires_at > now()
$$;

create function public.accept_invitation(code text, new_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  invitation public.invitations;
begin
  update public.invitations set used_at = now()
    where code_hash = private.hash_code(code) and used_at is null and expires_at > now()
    returning * into invitation;
  if invitation.id is null then
    raise exception 'Invitation invalide ou expirée' using errcode = '22023';
  end if;
  insert into public.members (household_id, user_id, display_name, role)
    values (invitation.household_id, new_user_id, invitation.display_name, invitation.role);
end $$;

create function public.remove_member(member uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  target public.members;
begin
  if private.my_role() is distinct from 'owner' then
    raise exception 'Seul le responsable du foyer peut retirer un membre' using errcode = '42501';
  end if;
  select * into target from public.members
    where id = member and household_id = private.my_household_id();
  if target.id is null or target.role = 'owner' then
    raise exception 'Ce membre ne peut pas être retiré' using errcode = '22023';
  end if;
  delete from auth.users where id = target.user_id;
end $$;

-- ---------------------------------------------------------- Notifications

create function public.save_push_subscription(endpoint text, p256dh text, auth text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.my_member_id();
begin
  if me is null or private.my_role() = 'kiosk' then
    raise exception 'Notifications réservées aux adultes du foyer' using errcode = '42501';
  end if;
  if save_push_subscription.endpoint !~ '^https://' then
    raise exception 'Adresse de notification invalide' using errcode = '22023';
  end if;
  -- Un appareil n'appartient qu'à la dernière personne connectée dessus.
  delete from public.push_subscriptions s where s.endpoint = save_push_subscription.endpoint;
  insert into public.push_subscriptions (member_id, endpoint, p256dh, auth)
    values (me, save_push_subscription.endpoint, save_push_subscription.p256dh, save_push_subscription.auth);
end $$;

create function public.delete_push_subscription(endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions s
  where s.endpoint = delete_push_subscription.endpoint and s.member_id = private.my_member_id()
$$;


create function public.my_push_subscriptions() returns setof public.push_subscriptions
language sql stable security definer set search_path = '' as
$$ select * from public.push_subscriptions where member_id = private.my_member_id() $$;

create function private.due_reminders() returns table (task_id uuid, due_at timestamptz)
language sql stable set search_path = '' as $$
  select t.id, d.due_at
  from public.tasks t
  join public.households h on h.id = t.household_id
  -- Sans heure précise, le rappel part à 8 h.
  cross join lateral (
    select (t.due_on + coalesce(t.due_time, time '08:00')) at time zone h.timezone as due_at
  ) d
  where t.done_at is null and t.deleted_at is null and t.due_on is not null
    and d.due_at <= now() and d.due_at > now() - interval '2 hours'
    -- Pas de rappel pour une échéance déjà passée au moment où on l'a saisie.
    and d.due_at >= t.due_set_at
    and t.reminded_for is distinct from d.due_at
$$;

-- Réserve les rappels à envoyer : deux passages simultanés n'envoient rien en double.
create function public.claim_due_reminders()
returns table (task_id uuid, title text, member_id uuid, subscription_id uuid,
  endpoint text, p256dh text, auth text)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with claimed as (
    update public.tasks t set reminded_for = r.due_at
    from private.due_reminders() r
    where t.id = r.task_id and t.reminded_for is distinct from r.due_at
    returning t.id, t.title, t.household_id, t.assignee_id
  )
  select c.id, c.title, m.id, s.id, s.endpoint, s.p256dh, s.auth
  from claimed c
  join public.members m on m.household_id = c.household_id
    and m.role <> 'kiosk' and (c.assignee_id is null or c.assignee_id = m.id)
  join public.push_subscriptions s on s.member_id = m.id;
end $$;

-- Aucun appareil n'a pu être joint : le prochain passage réessaiera.
create function public.release_reminders(task_ids uuid[]) returns void
language sql security definer set search_path = '' as
$$ update public.tasks set reminded_for = null where id = any (task_ids) $$;

create function public.drop_push_subscriptions(subscription_ids uuid[]) returns void
language sql security definer set search_path = '' as
$$ delete from public.push_subscriptions where id = any (subscription_ids) $$;

create function public.check_cron_secret(secret text) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from private.secrets where name = 'cron_secret' and value = secret) $$;

create function public.get_vapid_keys() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_object_agg(name, value) from private.secrets where name in ('vapid_public', 'vapid_private')
$$;

create function public.init_vapid_keys(public_key text, private_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('vapid'));
  if public.get_vapid_keys() is null then
    insert into private.secrets values ('vapid_public', public_key), ('vapid_private', private_key);
  end if;
  return public.get_vapid_keys();
end $$;

-- ------------------------------------------------- Corbeille et sauvegarde

create function private.purge_trash() returns void
language sql set search_path = '' as $$
  delete from public.shopping_items where deleted_at < now() - interval '30 days';
  delete from public.tasks where deleted_at < now() - interval '30 days';
  delete from public.invitations where coalesce(used_at, expires_at) < now() - interval '30 days';
$$;

create function public.set_backup_key(public_key text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if private.my_role() is distinct from 'owner' then
    raise exception 'Seul le responsable du foyer gère la sauvegarde' using errcode = '42501';
  end if;
  update public.households set backup_public_key = public_key where id = private.my_household_id();
end $$;

create function public.export_backup() returns jsonb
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
      from public.tasks t where t.household_id = h.id), '[]')
  )
  from public.households h order by h.created_at limit 1
$$;

create function public.confirm_backup() returns void
language sql security definer set search_path = '' as
$$ update public.households set last_backup_at = now()
   where id = (select id from public.households order by created_at limit 1) $$;

-- Remet courses et tâches dans l'état de la sauvegarde. Ce qui a été ajouté depuis
-- part dans la corbeille : rien n'est perdu.
create function public.restore_backup(backup jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  household uuid := private.my_household_id();
  items int;
  todo int;
begin
  if private.my_role() is distinct from 'owner' then
    raise exception 'Seul le responsable du foyer peut restaurer' using errcode = '42501';
  end if;
  if backup ->> 'version' is distinct from '1'
    or jsonb_typeof(backup -> 'shopping_items') is distinct from 'array'
    or jsonb_typeof(backup -> 'tasks') is distinct from 'array' then
    raise exception 'Ce fichier n''est pas une sauvegarde de Mon Assistant' using errcode = '22023';
  end if;

  update public.shopping_items s set deleted_at = now()
    where s.household_id = household and s.deleted_at is null
      and not exists (select 1 from jsonb_array_elements(backup -> 'shopping_items') b
        where (b ->> 'id')::uuid = s.id);
  update public.tasks t set deleted_at = now()
    where t.household_id = household and t.deleted_at is null
      and not exists (select 1 from jsonb_array_elements(backup -> 'tasks') b
        where (b ->> 'id')::uuid = t.id);

  insert into public.shopping_items as s
      (id, household_id, label, quantity, done_at, created_at, deleted_at)
    select r.id, household, r.label, r.quantity, r.done_at, r.created_at, r.deleted_at
    from jsonb_populate_recordset(null::public.shopping_items, backup -> 'shopping_items') r
    on conflict (id) do update set label = excluded.label, quantity = excluded.quantity,
      done_at = excluded.done_at, deleted_at = excluded.deleted_at
      where s.household_id = household;
  get diagnostics items = row_count;

  insert into public.tasks as t
      (id, household_id, title, notes, assignee_id, priority, due_on, due_time, repeat, repeat_day,
       done_at, last_done_at, previous_due_on, due_set_at, reminded_for, created_at, deleted_at)
    select r.id, household, r.title, r.notes,
      -- Après une réinstallation, les membres ont un nouvel identifiant : on retrouve par le prénom.
      coalesce(
        (select m.id from public.members m where m.household_id = household and m.id = r.assignee_id),
        (select m.id from public.members m
          join jsonb_array_elements(backup -> 'members') b on b ->> 'display_name' = m.display_name
          where m.household_id = household and (b ->> 'id')::uuid = r.assignee_id limit 1)),
      r.priority, r.due_on, r.due_time, r.repeat, r.repeat_day, r.done_at, r.last_done_at,
      r.previous_due_on, now(), r.reminded_for, r.created_at, r.deleted_at
    from jsonb_populate_recordset(null::public.tasks, backup -> 'tasks') r
    on conflict (id) do update set title = excluded.title, notes = excluded.notes,
      assignee_id = excluded.assignee_id, priority = excluded.priority, due_on = excluded.due_on,
      due_time = excluded.due_time, repeat = excluded.repeat, repeat_day = excluded.repeat_day,
      done_at = excluded.done_at, last_done_at = excluded.last_done_at,
      previous_due_on = excluded.previous_due_on, due_set_at = excluded.due_set_at,
      reminded_for = excluded.reminded_for, deleted_at = excluded.deleted_at
      where t.household_id = household;
  get diagnostics todo = row_count;

  return jsonb_build_object('shopping_items', items, 'tasks', todo);
end $$;

-- --------------------------------------------- Qui peut appeler quoi

revoke execute on all functions in schema private from public, anon, authenticated, service_role;
grant execute on function private.my_household_id(), private.my_member_id(), private.my_role(),
  private.next_due(date, text, smallint, date) to authenticated;

revoke execute on function
  public.create_invitation(text, text), public.peek_invitation(text),
  public.accept_invitation(text, uuid), public.remove_member(uuid),
  public.save_push_subscription(text, text, text), public.delete_push_subscription(text),
  public.my_push_subscriptions(), public.claim_due_reminders(),
  public.release_reminders(uuid[]), public.drop_push_subscriptions(uuid[]),
  public.check_cron_secret(text), public.get_vapid_keys(), public.init_vapid_keys(text, text),
  public.set_backup_key(text), public.export_backup(), public.confirm_backup(),
  public.restore_backup(jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  public.create_invitation(text, text), public.remove_member(uuid),
  public.save_push_subscription(text, text, text), public.delete_push_subscription(text),
  public.my_push_subscriptions(), public.set_backup_key(text),
  public.restore_backup(jsonb)
to authenticated;

grant execute on function
  public.peek_invitation(text), public.accept_invitation(text, uuid),
  public.claim_due_reminders(), public.release_reminders(uuid[]),
  public.drop_push_subscriptions(uuid[]), public.check_cron_secret(text),
  public.get_vapid_keys(), public.init_vapid_keys(text, text),
  public.export_backup(), public.confirm_backup()
to service_role;
-- Propre à Supabase : temps réel, rappels toutes les 5 minutes, purge quotidienne de la corbeille.
create extension if not exists pg_cron;
create extension if not exists pg_net;

alter publication supabase_realtime add table public.shopping_items, public.tasks, public.members;

-- L'adresse des fonctions dépend du projet : elle est ajoutée une fois à la main, hors du dépôt.
--   insert into private.secrets values ('functions_url', 'https://<projet>.supabase.co/functions/v1');
create function private.call_reminders() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from private.due_reminders()) then
    perform net.http_post(
      url := (select value from private.secrets where name = 'functions_url') || '/push',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'x-cron-secret', (select value from private.secrets where name = 'cron_secret')),
      body := '{"action":"remind"}'::jsonb
    );
  end if;
end $$;
revoke execute on function private.call_reminders() from public, anon, authenticated, service_role;

select cron.schedule('rappels', '*/5 * * * *', 'select private.call_reminders()');
select cron.schedule('corbeille', '17 3 * * *', 'select private.purge_trash()');

insert into private.secrets values ('functions_url', 'https://fxstoarjrxwmscfawfrc.supabase.co/functions/v1');
-- L'outil de téléchargement ne sert qu'à l'installation.
drop extension if exists http;
