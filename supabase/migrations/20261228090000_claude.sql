-- Dictée depuis Claude : ajouter, jamais lire.
-- Le jeton remis à Claude désigne la personne et porte un `client_id`. Avec lui, la base répond
-- comme à quelqu'un sans foyer : aucune liste visible, aucune modification possible.
-- Seule la fonction `claude`, côté serveur, peut ajouter, par `add_from_claude`.

create or replace function private.my_household_id() returns uuid
language sql stable security definer set search_path = '' as
$$ select household_id from public.members where user_id = auth.uid() and auth.jwt() ->> 'client_id' is null $$;

create or replace function private.my_member_id() returns uuid
language sql stable security definer set search_path = '' as
$$ select id from public.members where user_id = auth.uid() and auth.jwt() ->> 'client_id' is null $$;

create or replace function private.my_role() returns text
language sql stable security definer set search_path = '' as
$$ select role from public.members where user_id = auth.uid() and auth.jwt() ->> 'client_id' is null $$;

-- Tout ou rien : une personne inconnue ou une valeur refusée n'ajoute aucun élément.
create function public.add_from_claude(person uuid, items jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me public.members;
  item jsonb;
  said text;
  assignee uuid;
begin
  select * into me from public.members m where m.user_id = person and m.role <> 'kiosk';
  if not found then raise exception 'Aucun foyer pour ce compte' using errcode = '42501'; end if;
  if jsonb_array_length(items) not between 1 and 40 then
    raise exception 'Entre 1 et 40 éléments à la fois' using errcode = '22023';
  end if;

  for item in select * from jsonb_array_elements(items) loop
    said := lower(btrim(coalesce(item ->> 'person', '')));
    if item ->> 'kind' = 'shopping' or said = 'nous' then assignee := null;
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
      else raise exception 'Type inconnu' using errcode = '22023';
    end case;
  end loop;
  return jsonb_array_length(items);
end $$;
revoke execute on function public.add_from_claude(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.add_from_claude(uuid, jsonb) to service_role;
