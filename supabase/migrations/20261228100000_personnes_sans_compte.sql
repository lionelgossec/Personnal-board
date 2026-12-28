-- Personnes du foyer sans compte : on peut leur attribuer un rendez-vous ou une tâche,
-- elles ne se connectent pas et ne reçoivent rien.

alter table public.members alter column user_id drop not null;
alter table public.members drop constraint members_role_check;
alter table public.members add constraint members_role_check
  check (role in ('owner', 'adult', 'kiosk', 'person'));
alter table public.members add constraint members_account_check
  check ((role = 'person') = (user_id is null));

create function public.add_person(name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  added uuid;
begin
  if private.my_role() is distinct from 'owner' then
    raise exception 'Seul le responsable du foyer peut ajouter une personne' using errcode = '42501';
  end if;
  -- Deux prénoms identiques rendraient la dictée ambiguë.
  if exists (select 1 from public.members m where m.household_id = private.my_household_id()
      and m.role <> 'kiosk' and lower(m.display_name) = lower(btrim(name))) then
    raise exception 'Ce prénom est déjà dans le foyer' using errcode = '22023';
  end if;
  insert into public.members (household_id, display_name, role)
    values (private.my_household_id(), btrim(name), 'person') returning id into added;
  return added;
end $$;
revoke execute on function public.add_person(text) from public, anon, authenticated, service_role;
grant execute on function public.add_person(text) to authenticated;

create or replace function public.remove_member(member uuid) returns void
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
  if target.user_id is null then delete from public.members where id = target.id;
  else delete from auth.users where id = target.user_id;
  end if;
end $$;

create or replace function public.accept_invitation(code text, new_user_id uuid) returns void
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
  -- La personne était déjà dans le foyer sans compte : elle garde ses rendez-vous et ses tâches.
  if invitation.role = 'adult' then
    update public.members m set user_id = new_user_id, role = 'adult'
      where m.household_id = invitation.household_id and m.role = 'person'
        and lower(m.display_name) = lower(invitation.display_name);
    if found then return; end if;
  end if;
  insert into public.members (household_id, user_id, display_name, role)
    values (invitation.household_id, new_user_id, invitation.display_name, invitation.role);
end $$;

-- Rappel d'une personne sans compte : il part aux adultes, avec son prénom.
create function private.title_for(title text, assignee uuid) returns text
language sql stable set search_path = '' as $$
  select coalesce((select title || ' (' || m.display_name || ')' from public.members m
    where m.id = assignee and m.role = 'person'
      and position(lower(m.display_name) in lower(title)) = 0), title)
$$;
create function private.is_reminded(member public.members, assignee uuid) returns boolean
language sql stable set search_path = '' as $$
  select member.role in ('owner', 'adult') and (assignee is null or assignee = member.id
    or exists (select 1 from public.members p where p.id = assignee and p.role = 'person'))
$$;
revoke execute on function private.title_for(text, uuid), private.is_reminded(public.members, uuid)
  from public, anon, authenticated, service_role;

create or replace function public.claim_due_reminders()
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
  select c.id, private.title_for(c.title, c.assignee_id), m.id, s.id, s.endpoint, s.p256dh, s.auth
  from claimed c
  join public.members m on m.household_id = c.household_id and private.is_reminded(m, c.assignee_id)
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
    returning e.id, e.title, e.start_time, e.starts_on, e.household_id, e.assignee_id
  )
  select c.id, private.title_for(c.title, c.assignee_id), c.start_time,
    c.starts_on = (now() at time zone h.timezone)::date, m.id, s.id, s.endpoint, s.p256dh, s.auth
  from claimed c
  join public.households h on h.id = c.household_id
  join public.members m on m.household_id = c.household_id and private.is_reminded(m, c.assignee_id)
  join public.push_subscriptions s on s.member_id = m.id;
end $$;
