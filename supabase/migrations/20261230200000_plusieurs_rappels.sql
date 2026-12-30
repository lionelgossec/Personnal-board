-- Plusieurs rappels pour un même rendez-vous, du foyer ou du travail : « hour+eve ».
-- Les choix simples s'écrivent comme avant : aucune ligne à convertir, et les sauvegardes restent lisibles.

alter table public.events drop constraint events_reminder_check;
alter table public.events add constraint events_reminder_check
  check (reminder in ('none', 'hour', 'eve', 'hour+eve'));
alter table public.work_items drop constraint work_items_alert_check;
alter table public.work_items add constraint work_items_alert_check
  check (alert in ('none', 'quarter', 'hour', 'eve', 'quarter+hour', 'quarter+eve', 'hour+eve', 'quarter+hour+eve'));

create or replace function private.due_event_reminders() returns table (event_id uuid, due_at timestamptz, day date)
language sql stable set search_path = '' as $$
  select e.id, d.due_at, o.day
  from public.events e
  join public.households h on h.id = e.household_id
  -- Évite de calculer sur tout l'historique.
  cross join lateral (
    select current_date + n as day from generate_series(-2, 2) n
    where private.occurs_on(e, current_date + n)
  ) o
  cross join lateral unnest(string_to_array(e.reminder, '+')) as c(choice)
  -- La veille à 18 h, ou une heure avant (8 h s'il dure toute la journée).
  cross join lateral (
    select (case
      when c.choice = 'eve' then o.day - 1 + time '18:00'
      when e.start_time is null then o.day + time '08:00'
      else o.day + e.start_time - interval '1 hour'
    end) at time zone h.timezone as due_at
  ) d
  where e.reminder <> 'none' and e.deleted_at is null
    and d.due_at <= now() and d.due_at > now() - interval '50 minutes'
    and d.due_at >= e.due_set_at
    and e.reminded_for is distinct from d.due_at
$$;

create or replace function private.due_work_reminders() returns table (item_id uuid, due_at timestamptz)
language sql stable set search_path = '' as $$
  -- Une heure et 15 minutes avant tombent dans la même fenêtre : seul le dernier rappel arrivé à son heure compte.
  select distinct on (w.id) w.id, d.due_at
  from public.work_items w
  join public.members m on m.id = w.member_id
  join public.households h on h.id = m.household_id
  cross join lateral (
    -- Un document ou une réponse prévient plusieurs fois, à 8 h.
    select (w.due_on - n + time '08:00') at time zone h.timezone as due_at
      from unnest(w.alert_days) n where w.kind in ('document', 'answer')
    union all
    select (case
      when c.choice = 'eve' then w.due_on - 1 + time '18:00'
      when w.start_time is null then w.due_on + time '08:00'
      when c.choice = 'hour' then w.due_on + w.start_time - interval '1 hour'
      else w.due_on + w.start_time - interval '15 minutes'
    end) at time zone h.timezone
      from unnest(string_to_array(w.alert, '+')) as c(choice) where w.kind = 'meeting' and w.alert <> 'none'
    union all
    select (case when w.kind = 'task' then w.due_on + time '08:00' else w.due_on + w.start_time end) at time zone h.timezone
      where w.kind in ('task', 'reminder', 'focus')
  ) d
  where w.done_at is null and w.deleted_at is null
    -- Évite de calculer sur tout l'historique.
    and w.due_on between current_date - 2 and current_date + 9
    and d.due_at <= now() and d.due_at > now() - interval '50 minutes'
    and d.due_at >= w.due_set_at
    -- Jamais un rappel plus ancien que le dernier envoyé.
    and (w.reminded_for is null or d.due_at > w.reminded_for)
  order by w.id, d.due_at desc
$$;
