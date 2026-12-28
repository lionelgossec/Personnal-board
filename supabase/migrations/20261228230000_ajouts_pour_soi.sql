-- Une tâche ajoutée depuis Claude sans précision revient à la personne qui parle, comme un rendez-vous.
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
    -- Sans précision, un rendez-vous ou une tâche est pour la personne qui parle.
    elsif said in ('', 'moi') then assignee := me.id;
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
