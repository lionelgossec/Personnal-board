import { useState } from 'react'
import { eventsOn, today } from '../lib/calendar'
import { dueHouse } from '../lib/house'
import { mealName } from '../lib/meals'
import { toBuy } from '../lib/shopping'
import { useHome } from '../lib/store'
import { openTasks } from '../lib/tasks'
import type { Task } from '../lib/types'
import { EventRow, EventSheet, type EventDraft } from '../ui/Events'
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
  return (
    <section className="card">
      <header className="card-head">
        <h2>Aujourd’hui</h2>
        <a href="#/agenda" aria-label="Voir l’agenda">Tout voir</a>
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

/** Téléphone : l'essentiel, puis « Tout voir ». */
export function PhoneHome() {
  const { tasks, homeItems, loaded, items, meals, recipes, online } = useHome()
  const [editing, setEditing] = useState<Task | null>(null)
  const house = dueHouse(homeItems)
  const open = openTasks(tasks)
  const left = toBuy(items)
  const meal = meals.find((m) => m.day === today())
  const tonight = mealName(meal, recipes)
  const recipe = recipes.find((r) => r.id === meal?.recipe_id)
  return (
    <>
      <VoiceButton />
      <TodayCard />
      <section className="card">
        <header className="card-head">
          <h2>À faire</h2>
          <a href="#/taches" aria-label="Voir toutes les tâches">Tout voir</a>
        </header>
        {!loaded
          ? <p className="empty">{online ? 'Chargement…' : 'Les tâches reviendront avec le réseau.'}</p>
          : open.length || house.length
            ? (
              <ul className="rows">
                {house.slice(0, 2).map((i) => <HouseTaskRow key={i.id} item={i} />)}
                {open.slice(0, 4 - Math.min(house.length, 2)).map((t) => <TaskRow key={t.id} task={t} onEdit={setEditing} />)}
              </ul>
            )
            : <p className="empty">Rien à faire. <a href="#/taches">Ajouter une tâche</a></p>}
      </section>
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
      {editing && <TaskSheet task={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

/** iPad et ordinateur : tout côte à côte, utilisable directement. */
export function WideHome() {
  const { items } = useHome()
  const left = toBuy(items).length
  return (
    <div className="columns">
      <section>
        <VoiceButton />
        <TodayCard />
        <div className="tiles"><WeatherTile /><HouseTile /></div>
        <header className="card-head"><h2>Repas de la semaine</h2></header>
        <MealWeek compact />
      </section>
      <section><header className="card-head"><h2>À faire</h2></header><TaskLists compact /></section>
      <section>
        <header className="card-head"><h2>Courses</h2><span className="meta">{left} à acheter</span></header>
        <ShoppingList />
      </section>
    </div>
  )
}
