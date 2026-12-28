-- Propre à Supabase : temps réel et rappels de l'espace de travail.
alter publication supabase_realtime add table public.work_items;

create or replace function private.call_reminders() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from private.due_reminders()) or exists (select 1 from private.due_event_reminders())
    or exists (select 1 from private.due_work_reminders()) then
    perform net.http_post(
      url := (select value from private.secrets where name = 'functions_url') || '/push',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'x-cron-secret', (select value from private.secrets where name = 'cron_secret')),
      body := '{"action":"remind"}'::jsonb
    );
  end if;
end $$;
