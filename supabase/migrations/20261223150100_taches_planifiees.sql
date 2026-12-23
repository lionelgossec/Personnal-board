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
