-- Lot 2 : plafond mensuel de l'assistant vocal (5 $, tous foyers confondus : une seule clé OpenAI).
-- On réserve un maximum avant chaque appel, puis on ramène au coût réel : le plafond tient
-- même si plusieurs demandes partent en même temps ou si un appel se perd.

create table private.ai_usage (
  month date primary key,
  -- En millionièmes de dollar.
  spent bigint not null default 0 check (spent >= 0)
);
alter table private.ai_usage enable row level security;
revoke all on private.ai_usage from public, anon, authenticated, service_role;

create function private.ai_month() returns date language sql stable set search_path = '' as
$$ select date_trunc('month', now() at time zone 'Europe/Paris')::date $$;

create function public.reserve_ai(amount bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if amount <= 0 or amount > 5000000 then return false; end if;
  insert into private.ai_usage as u (month, spent) values (private.ai_month(), amount)
    on conflict (month) do update set spent = u.spent + excluded.spent
      where u.spent + excluded.spent <= 5000000;
  return found;
end $$;

create function public.settle_ai(reserved bigint, actual bigint) returns void
language sql security definer set search_path = '' as $$
  update private.ai_usage set spent = greatest(0, spent - reserved + greatest(0, actual))
  where month = private.ai_month()
$$;

-- Affiché dans les réglages, en dollars.
create function public.ai_spent() returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((select round(spent / 1000000.0, 2) from private.ai_usage
    where month = private.ai_month()), 0)
  where private.my_household_id() is not null
$$;

revoke execute on function private.ai_month(), public.reserve_ai(bigint),
  public.settle_ai(bigint, bigint), public.ai_spent() from public, anon, authenticated, service_role;
grant execute on function public.reserve_ai(bigint), public.settle_ai(bigint, bigint) to service_role;
grant execute on function public.ai_spent() to authenticated;
