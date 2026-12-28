import { useState } from 'react'
import { eventsOn, today } from '../lib/calendar'
import { useReserved } from '../lib/device'
import { dueHouse } from '../lib/house'
import { mealName } from '../lib/meals'
import { toBuy } from '../lib/shopping'
import { useHome } from '../lib/store'
import { isOverdue, openTasks } from '../lib/tasks'
import type { HomeItem, Task } from '../lib/types'
import { EventRow, EventSheet, type EventDraft } from '../ui/Events'
import { ReminderCard } from '../ui/Reminders'
import { ShoppingList } from '../ui/Shopping'
import { HouseTaskRow } from '../ui/House'
import { TaskRow, TaskSheet } from '../ui/Tasks'
import { VoiceButton } from '../ui/Voice'
import { HouseTile } from './House'
import { MealWeek } from './Meals'
import { TaskLists } from './Tasks'
import { WeatherTile } from './Weather'

function TodayCard() {
  const { events, holidays, loaded, online } = useHome()
  const [editing, setEditing] = useState<EventDraft | null>(null)
  const day = today()
  const list = eventsOn(events, day, holidays)
  const reserved = useReserved('agenda', loaded, 110)
  return (
    <section className="card" {...reserved}>
      <header className="card-head">
        <h2>Aujourd’hui</h2>
        <a href="#/agenda">Tout voir<span className="unseen"> : agenda</span></a>
      </header>
      {!loaded
        ? <p className="empty">{online ? 'Chargement…' : 'L’agenda reviendra avec le réseau.'}</p>
        : list.length
          ? <ul className="rows">{list.map((e) => <EventRow key={e.id} event={e} onEdit={(event) => setEditing({ ...event, day })} />)}</ul>
          : <p className="empty">Rien de prévu.</p>}
      {editing && <EventSheet event={editing} onClose={() => setEditing(null)} />}
    </section>
  )
}

type Todo = { late: boolean; house: HomeItem } | { late: boolean; task: Task }

/** Quatre lignes au plus. Les retards n'en prennent que deux s'il y a de quoi remplir le reste. */
function shortList(house: HomeItem[], open: Task[]) {
  const todos: Todo[] = [
    ...house.map((item) => ({ late: item.due_on! < today(), house: item })),
    ...open.map((task) => ({ late: isOverdue(task), task })),
  ]
  const rest = todos.filter((t) => !t.late)
  const late = todos.filter((t) => t.late).slice(0, Math.max(2, 4 - rest.length))
  return [...late, ...rest.slice(0, 4 - late.length)]
}

/** Téléphone : l'essentiel, puis « Tout voir ». */
export function PhoneHome() {
  const { tasks, homeItems, loaded, items, meals, recipes, online } = useHome()
  const [openId, setOpenId] = useState<string | null>(null)
  const reserved = useReserved('taches', loaded, 290)
  const house = dueHouse(homeItems)
  const open = openTasks(tasks)
  const count = house.length + open.length
  const left = toBuy(items)
  const meal = meals.find((m) => m.day === today())
  const tonight = mealName(meal, recipes)
  const recipe = recipes.find((r) => r.id === meal?.recipe_id)
  const opened = tasks.find((t) => t.id === openId)
  return (
    <>
      <VoiceButton />
      <TodayCard />
      <section className="card" {...reserved}>
        <header className="card-head">
          <h2>À faire</h2>
          <a href="#/taches">Tout voir{count > 0 && ` (${count})`}<span className="unseen"> : tâches</span></a>
        </header>
        {!loaded
          ? <p className="empty">{online ? 'Chargement…' : 'Les tâches reviendront avec le réseau.'}</p>
          : count
            ? (
              <ul className="rows">
                {shortList(house, open).map((t) => ('house' in t
                  ? <HouseTaskRow key={t.house.id} item={t.house} />
                  : <TaskRow key={t.task.id} task={t.task} onOpen={(task) => setOpenId(task.id)} />))}
              </ul>
            )
            : <p className="empty">Rien à faire. <a href="#/taches">Ajouter une tâche</a></p>}
      </section>
      <ReminderCard />
      <div className="tiles">
        <a className="tile peach" href={recipe ? `#/recette/${recipe.id}` : '#/repas'}>
          <span>Ce soir</span>
          <strong>{loaded ? tonight || 'À choisir' : '…'}</strong>
          <span className="clip">{recipe ? 'Voir la recette' : 'Voir la semaine'}</span>
        </a>
        <a className="tile" href="#/courses">
          <span>Courses</span>
          <strong>{left.length ? `${left.length} ${left.length > 1 ? 'articles' : 'article'}` : 'Liste vide'}</strong>
          <span className="clip">{left.map((i) => i.label).join(', ') || 'Ajouter un article'}</span>
        </a>
        <WeatherTile />
        <HouseTile />
      </div>
      {opened && <TaskSheet key={opened.id} task={opened} onClose={() => setOpenId(null)} />}
    </>
  )
}

/** iPad et ordinateur : tout côte à côte, utilisable directement. */
export function WideHome() {
  return (
    <div className="columns">
      <section>
        <VoiceButton />
        <TodayCard />
        <ReminderCard />
        <div className="tiles"><WeatherTile /><HouseTile /></div>
        <header className="card-head"><h2>Repas de la semaine</h2></header>
        <MealWeek compact />
      </section>
      <section><header className="card-head"><h2>À faire</h2></header><TaskLists compact /></section>
      <section>
        <header className="card-head"><h2>Courses</h2></header>
        <ShoppingList />
      </section>
    </div>
  )
}
