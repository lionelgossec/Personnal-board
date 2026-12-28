-- Espace de travail du responsable du foyer. Privé : ni les autres membres, ni l'accès Foyer,
-- ni le jeton de Claude ne le voient. C'est la base qui le garantit, pas l'écran.

-- ---------------------------------------------------------------- Table

create table public.work_items (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null default private.my_member_id()
    references public.members (id) on delete cascade,
  kind text not null check (kind in ('task', 'reminder', 'meeting', 'focus', 'document', 'answer')),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  -- Date prévue, ou date limite pour un document et une réponse. Seule une tâche peut s'en passer.
  due_on date,
  start_time time,
  -- Rendez-vous seulement.
  end_time time,
  place text not null default '' check (char_length(place) <= 300),
  alert text not null default 'quarter' check (alert in ('none', 'quarter', 'hour', 'eve')),
  -- Concentration seulement : durée, et document préparé.
  minutes smallint not null default 90 check (minutes between 5 and 480),
  target_id uuid,
  -- Document et réponse : alertes à 8 h, tant de jours avant.
  alert_days smallint[] not null default '{3,1,0}' check (alert_days <@ '{0,1,3,7}'::smallint[]),
  -- Réponse : attendue (vrai) ou à donner (faux).
  waiting boolean not null default true,
  done_at timestamptz,
  due_set_at timestamptz not null default now(),
  reminded_for timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (member_id, id),
  foreign key (member_id, target_id) references public.work_items (member_id, id) on delete set null (target_id),
  check (due_on is not null or (kind = 'task' and start_time is null)),
  check (start_time is not null or (end_time is null and kind not in ('reminder', 'focus')))
);
create index work_items_target on public.work_items (member_id, target_id);

create function private.work_items_before_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if current_user <> 'authenticated' or tg_op <> 'UPDATE' then return new; end if;
  -- Une alerte dont l'heure est déjà passée au moment du changement ne part pas.
  if (new.kind, new.due_on, new.start_time, new.alert, new.alert_days)
    is distinct from (old.kind, old.due_on, old.start_time, old.alert, old.alert_days) then
    new.due_set_at := now();
  end if;
  if new.deleted_at is not null then new.deleted_at := coalesce(old.deleted_at, now()); end if;
  return new;
end $$;
create trigger work_items_before_write before insert or update on public.work_items
  for each row execute function private.work_items_before_write();

-- ------------------------------------------------------------ Règles d'accès

alter table public.work_items enable row level security;
revoke all on public.work_items from public, anon, authenticated;
grant select on public.work_items to authenticated;
grant insert (id, kind, title, due_on, start_time, end_time, place, alert, minutes, target_id, alert_days, waiting)
  on public.work_items to authenticated;
grant update (kind, title, due_on, start_time, end_time, place, alert, minutes, target_id, alert_days, waiting,
  done_at, deleted_at) on public.work_items to authenticated;

create policy "lire son travail" on public.work_items for select to authenticated
  using (member_id = (select private.my_member_id()) and (select private.my_role()) = 'owner');
create policy "ajouter à son travail" on public.work_items for insert to authenticated
  with check (member_id = (select private.my_member_id()) and (select private.my_role()) = 'owner');
create policy "modifier son travail" on public.work_items for update to authenticated
  using (member_id = (select private.my_member_id()) and (select private.my_role()) = 'owner')
  with check (member_id = (select private.my_member_id()));

-- --------------------------------------------------------------- Alertes

create function private.due_work_reminders() returns table (item_id uuid, due_at timestamptz)
language sql stable set search_path = '' as $$
  select w.id, d.due_at
  from public.work_items w
  join public.members m on m.id = w.member_id
  join public.households h on h.id = m.household_id
  cross join lateral (
    -- Un document ou une réponse prévient plusieurs fois, à 8 h.
    select (w.due_on - n + time '08:00') at time zone h.timezone as due_at
      from unnest(w.alert_days) n where w.kind in ('document', 'answer')
    union all
    select (case
      when w.kind = 'meeting' and w.alert = 'eve' then w.due_on - 1 + time '18:00'
      when w.kind = 'task' or w.start_time is null then w.due_on + time '08:00'
      when w.kind = 'meeting' and w.alert = 'hour' then w.due_on + w.start_time - interval '1 hour'
      when w.kind = 'meeting' then w.due_on + w.start_time - interval '15 minutes'
      else w.due_on + w.start_time
    end) at time zone h.timezone
      where w.kind not in ('document', 'answer') and not (w.kind = 'meeting' and w.alert = 'none')
  ) d
  where w.done_at is null and w.deleted_at is null
    -- Évite de calculer sur tout l'historique.
    and w.due_on between current_date - 2 and current_date + 9
    and d.due_at <= now() and d.due_at > now() - interval '50 minutes'
    and d.due_at >= w.due_set_at
    and w.reminded_for is distinct from d.due_at
$$;

create function public.claim_work_reminders()
returns table (item_id uuid, title text, kind text, start_time time, minutes smallint, place text,
  waiting boolean, days_left integer, member_id uuid, subscription_id uuid, endpoint text, p256dh text, auth text)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with claimed as (
    update public.work_items w set reminded_for = r.due_at
    from private.due_work_reminders() r
    where w.id = r.item_id and w.reminded_for is distinct from r.due_at
    returning w.*
  )
  select c.id, c.title, c.kind, c.start_time, c.minutes, c.place, c.waiting,
    c.due_on - (now() at time zone h.timezone)::date, c.member_id, s.id, s.endpoint, s.p256dh, s.auth
  from claimed c
  join public.members m on m.id = c.member_id
  join public.households h on h.id = m.household_id
  join public.push_subscriptions s on s.member_id = c.member_id;
end $$;

create function public.release_work_reminders(item_ids uuid[]) returns void
language sql security definer set search_path = '' as
$$ update public.work_items set reminded_for = null where id = any (item_ids) $$;

-- ------------------------------------------------- Ajout depuis Claude, sans lecture

create or replace function public.add_from_claude(person uuid, items jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me public.members;
  item jsonb;
  said text;
  assignee uuid;
  recipe uuid;
begin
  select * into me from public.members m where m.user_id = person and m.role <> 'kiosk';
  if not found then raise exception 'Aucun foyer pour ce compte' using errcode = '42501'; end if;
  if jsonb_array_length(items) not between 1 and 80 then
    raise exception 'Entre 1 et 80 éléments à la fois' using errcode = '22023';
  end if;

  for item in select * from jsonb_array_elements(items) loop
    said := lower(btrim(coalesce(item ->> 'person', '')));
    if item ->> 'kind' in ('shopping', 'recipe', 'work') or said = 'nous' then assignee := null;
    -- Sans précision, un rendez-vous est pour la personne qui parle, une tâche pour les deux.
    elsif said = '' then assignee := case when item ->> 'kind' = 'event' then me.id end;
    elsif said = 'moi' then assignee := me.id;
    else
      select m.id into assignee from public.members m
        where m.household_id = me.household_id and m.role <> 'kiosk' and lower(m.display_name) = said limit 1;
      if not found then
        raise exception 'Personne inconnue : %', item ->> 'person' using errcode = '22023';
      end if;
    end if;

    case item ->> 'kind'
      when 'shopping' then
        insert into public.shopping_items (household_id, label, quantity)
          values (me.household_id, btrim(item ->> 'title'), coalesce(btrim(item ->> 'quantity'), ''));
      when 'task' then
        insert into public.tasks (household_id, title, assignee_id, due_on, due_time)
          values (me.household_id, btrim(item ->> 'title'), assignee,
            (item ->> 'date')::date, (item ->> 'time')::time);
      when 'event' then
        insert into public.events
            (household_id, title, assignee_id, starts_on, start_time, end_time, reminder)
          values (me.household_id, btrim(item ->> 'title'), assignee,
            (item ->> 'date')::date, (item ->> 'time')::time, (item ->> 'end_time')::time, 'hour');
      when 'recipe' then
        -- Un envoi répété ne crée pas la même recette deux fois.
        select r.id into recipe from public.recipes r
          where r.household_id = me.household_id and r.deleted_at is null
            and lower(r.name) = lower(btrim(item ->> 'title')) and r.ingredients = item ->> 'ingredients' limit 1;
        if not found then
          insert into public.recipes (household_id, name, ingredients, instructions)
            values (me.household_id, btrim(item ->> 'title'), item ->> 'ingredients', coalesce(item ->> 'instructions', ''))
            returning id into recipe;
        end if;
        -- Un soir qui a déjà sa recette la garde. Un repas seulement écrit reçoit la sienne.
        if item ->> 'date' is not null then
          insert into public.meals as d (household_id, day, recipe_id, label)
            values (me.household_id, (item ->> 'date')::date, recipe, btrim(item ->> 'title'))
            on conflict (household_id, day) do update set recipe_id = excluded.recipe_id, label = excluded.label
              where not exists (select 1 from public.recipes r where r.id = d.recipe_id and r.deleted_at is null);
        end if;
      when 'work' then
        if me.role <> 'owner' then
          raise exception 'L''espace de travail est réservé au responsable du foyer' using errcode = '22023';
        end if;
        insert into public.work_items (member_id, kind, title, due_on, start_time, end_time, minutes, place, alert_days, waiting)
          values (me.id, item ->> 'type', btrim(item ->> 'title'), (item ->> 'date')::date,
            (item ->> 'time')::time, (item ->> 'end_time')::time, coalesce((item ->> 'minutes')::smallint, 90),
            coalesce(btrim(item ->> 'place'), ''),
            case when jsonb_typeof(item -> 'alert_days') = 'array'
              then array(select jsonb_array_elements_text(item -> 'alert_days')::smallint) else '{3,1,0}' end,
            coalesce((item ->> 'waiting')::boolean, true));
      else raise exception 'Type inconnu' using errcode = '22023';
    end case;
  end loop;
  return jsonb_array_length(items);
end $$;

-- ------------------------------------------------- Corbeille et sauvegarde

create or replace function private.purge_trash() returns void
language sql set search_path = '' as $$
  delete from public.shopping_items where deleted_at < now() - interval '30 days';
  delete from public.tasks where deleted_at < now() - interval '30 days';
  delete from public.events where deleted_at < now() - interval '30 days';
  delete from public.recipes where deleted_at < now() - interval '30 days';
  delete from public.home_items where deleted_at < now() - interval '30 days';
  delete from public.work_items where deleted_at < now() - interval '30 days';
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
      from public.weather_places p where p.household_id = h.id), '[]'),
    'work_items', coalesce((select jsonb_agg(to_jsonb(w) order by w.created_at)
      from public.work_items w join public.members m on m.id = w.member_id where m.household_id = h.id), '[]')
  )
  from public.households h order by h.created_at limit 1
$$;

-- La restauration des lots 1 à 3 garde son rôle ; celle-ci la complète.
alter function public.restore_backup(jsonb) rename to restore_backup_lot3;
alter function public.restore_backup_lot3(jsonb) set schema private;

create function public.restore_backup(backup jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  -- Contrôle le rôle et le fichier avant tout : seul le responsable arrive plus loin.
  result jsonb := private.restore_backup_lot3(backup);
  me uuid := private.my_member_id();
  n int;
begin
  -- Une sauvegarde plus ancienne ne dit rien du travail : on n'y touche pas.
  if jsonb_typeof(backup -> 'work_items') = 'array' then
    update public.work_items w set deleted_at = now()
      where w.member_id = me and w.deleted_at is null
        and not exists (select 1 from jsonb_array_elements(backup -> 'work_items') b
          where (b ->> 'id')::uuid = w.id);
    insert into public.work_items as w
        (id, member_id, kind, title, due_on, start_time, end_time, place, alert, minutes, target_id,
         alert_days, waiting, done_at, due_set_at, reminded_for, created_at, deleted_at)
      select r.id, me, r.kind, r.title, r.due_on, r.start_time, r.end_time, r.place, r.alert, r.minutes,
        r.target_id, r.alert_days, r.waiting, r.done_at, now(), r.reminded_for, r.created_at, r.deleted_at
      from jsonb_populate_recordset(null::public.work_items, backup -> 'work_items') r
      on conflict (id) do update set kind = excluded.kind, title = excluded.title, due_on = excluded.due_on,
        start_time = excluded.start_time, end_time = excluded.end_time, place = excluded.place,
        alert = excluded.alert, minutes = excluded.minutes, target_id = excluded.target_id,
        alert_days = excluded.alert_days, waiting = excluded.waiting, done_at = excluded.done_at,
        due_set_at = excluded.due_set_at, reminded_for = excluded.reminded_for, deleted_at = excluded.deleted_at
        where w.member_id = me;
    get diagnostics n = row_count;
    result := result || jsonb_build_object('work_items', n);
  end if;
  return result;
end $$;

-- --------------------------------------------- Qui peut appeler quoi

revoke execute on function private.work_items_before_write(), private.due_work_reminders(),
  private.restore_backup_lot3(jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.claim_work_reminders(), public.release_work_reminders(uuid[]),
  public.restore_backup(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.claim_work_reminders(), public.release_work_reminders(uuid[]) to service_role;
grant execute on function public.restore_backup(jsonb) to authenticated;
