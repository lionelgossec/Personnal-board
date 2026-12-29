import { useLayoutEffect, useRef, useState } from 'react'
import { eventsOn, today } from '../lib/calendar'
import { useReserved } from '../lib/device'
import { dueHouse } from '../lib/house'
import { mealName } from '../lib/meals'
import { toBuy } from '../lib/shopping'
import { useHome } from '../lib/store'
import { isOverdue, openTasks } from '../lib/tasks'
import type { Event, HomeItem, Task, WorkItem } from '../lib/types'
import { homeWork, nextToday } from '../lib/work'
import { Dock } from '../ui/Dock'
import { EventRow, EventSheet, type EventDraft } from '../ui/Events'
import { Icon } from '../ui/Icon'
import { ReminderCard } from '../ui/Reminders'
import { ShoppingList } from '../ui/Shopping'
import { HouseTaskRow } from '../ui/House'
import { WorkHomeRow, WorkTodoRow } from '../ui/Work'
import { TaskRow, TaskSheet } from '../ui/Tasks'
import { VoiceButton } from '../ui/Voice'
import { HouseTile } from './House'
import { MealWeek } from './Meals'
import { TaskLists } from './Tasks'
import { WeatherTile } from './Weather'

function TodayCard() {
  const { events, holidays, workItems, loaded, online } = useHome()
  const [editing, setEditing] = useState<EventDraft | null>(null)
  const day = today()
  const now = new Date().toTimeString().slice(0, 5)
  const list = eventsOn(events, day, holidays)
  const work = nextToday(workItems, now, day)
  // La ligne du travail se range à son heure.
  const before = work.length ? list.filter((e) => (e.start_time ?? '') <= work[0].start_time!) : []
  const row = (e: Event) => <EventRow key={e.id} event={e} past={(e.end_time ?? e.start_time ?? '24') < now} onEdit={(event) => setEditing({ ...event, day })} />
  const reserved = useReserved('agenda', loaded, 110)
  return (
    <section className="card today" {...reserved}>
      <header className="card-head">
        <h2>Aujourd’hui</h2>
        <a href="#/agenda">Tout voir{list.length > 0 && ` (${list.length})`}<span className="unseen"> : agenda</span></a>
      </header>
      {!loaded
        ? <p className="empty">{online ? 'Chargement…' : 'L’agenda reviendra avec le réseau.'}</p>
        : list.length || work.length
          ? <ul className="rows">{before.map(row)}<WorkHomeRow items={work} />{list.slice(before.length).map(row)}</ul>
          : <p className="empty">Rien de prévu.</p>}
      {editing && <EventSheet event={editing} onClose={() => setEditing(null)} />}
    </section>
  )
}

type Todo = { late: boolean; house: HomeItem } | { late: boolean; task: Task } | { late: boolean; work: WorkItem }

function lastTask(rows: HTMLElement[]) {
  const work = rows.filter((row) => row.classList.contains('work'))
  const last = rows.length - 1
  return rows.splice(work.length === 1 && work[0] === rows[last] ? last - 1 : last, 1)[0]
}

/**
 * Tient l'accueil du téléphone dans l'écran : retire des lignes tant que le bas passe sous le bouton pour parler, fixé au-dessus du menu.
 * La liste la plus longue cède d'abord, à égalité les tâches ; chacune garde une ligne, et « Tout voir (n) » dit le total.
 * Aux rendez-vous, ceux qui sont passés partent en premier. Aux tâches, la dernière du travail reste.
 */
function useFit() {
  const page = useRef<HTMLDivElement>(null)
  const below = useRef<HTMLDivElement>(null)
  const fit = useRef(() => {
    const menu = document.querySelector('.dock') ?? document.querySelector('nav')
    // Un panneau peut être ouvert depuis une ligne : ne pas la retirer sous lui.
    if (!page.current || !below.current || !menu || document.querySelector('dialog[open]')) return
    const [events, tasks] = ['.today', '.todo'].map((list) => [...page.current!.querySelectorAll<HTMLElement>(`${list} .rows > li`)])
    for (const row of [...events, ...tasks]) row.hidden = false
    const past = events.filter((row) => row.classList.contains('past'))
    const leaving = [...past, ...events.filter((row) => !past.includes(row)).reverse()]
    const room = menu.getBoundingClientRect().top - 10
    while (below.current.getBoundingClientRect().bottom + scrollY > room && Math.max(leaving.length, tasks.length) > 1) {
      const row = leaving.length > tasks.length ? leaving.shift()! : lastTask(tasks)
      row.hidden = true
    }
  }).current
  useLayoutEffect(fit)
  // Le reste change de taille tout seul : météo reçue, carte des rappels, police chargée, écran tourné.
  useLayoutEffect(() => {
    const observer = new ResizeObserver(fit)
    observer.observe(below.current!)
    window.addEventListener('resize', fit)
    document.fonts.ready.then(fit)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [fit])
  return { page, below }
}

/** Quatre lignes au plus. Les retards n'en prennent que deux s'il y a de quoi remplir le reste. Le travail en a toujours une. */
function shortList(house: HomeItem[], open: Task[], work: WorkItem[]) {
  const todos: Todo[] = [
    ...house.map((item) => ({ late: item.due_on! < today(), house: item })),
    ...[
      ...open.map((task) => ({ day: task.due_on, late: isOverdue(task), task })),
      ...work.map((item) => ({ day: item.due_on, late: !!item.due_on && item.due_on < today(), work: item })),
    ].sort((a, b) => (a.day ?? '9999').localeCompare(b.day ?? '9999')),
  ]
  const rest = todos.filter((t) => !t.late)
  const late = todos.filter((t) => t.late).slice(0, Math.max(2, 4 - rest.length))
  const list = [...late, ...rest.slice(0, 4 - late.length)]
  if (work.length && !list.some((t) => 'work' in t)) list.splice(3, 1, todos.find((t) => 'work' in t)!)
  return list
}

/** Téléphone : l'essentiel sans défiler, puis « Tout voir ». */
export function PhoneHome() {
  const { tasks, homeItems, workItems, loaded, items, meals, recipes, online } = useHome()
  const [openId, setOpenId] = useState<string | null>(null)
  const reserved = useReserved('taches', loaded, 200)
  const { page, below } = useFit()
  const house = dueHouse(homeItems)
  const open = openTasks(tasks)
  const count = house.length + open.length
  const work = homeWork(workItems, new Date().toTimeString().slice(0, 5))
  const left = toBuy(items)
  const meal = meals.find((m) => m.day === today())
  const tonight = mealName(meal, recipes)
  const recipe = recipes.find((r) => r.id === meal?.recipe_id)
  const opened = tasks.find((t) => t.id === openId)
  return (
    <div className="fit" ref={page}>
      <TodayCard />
      <section className="card todo" {...reserved}>
        <header className="card-head">
          <h2>À faire</h2>
          <a href="#/taches">Tout voir{count > 0 && ` (${count})`}<span className="unseen"> : tâches</span></a>
        </header>
        {!loaded
          ? <p className="empty">{online ? 'Chargement…' : 'Les tâches reviendront avec le réseau.'}</p>
          : count + work.length
            ? (
              <ul className="rows">
                {shortList(house, open, work).map((t) => ('house' in t ? <HouseTaskRow key={t.house.id} item={t.house} />
                  : 'work' in t ? <WorkTodoRow key={t.work.id} item={t.work} total={t.work === work[0] ? work.length : 1} />
                  : <TaskRow key={t.task.id} task={t.task} onOpen={(task) => setOpenId(task.id)} />))}
              </ul>
            )
            : <p className="empty">Rien à faire. <a href="#/taches">Ajouter une tâche</a></p>}
      </section>
      <div className="below" ref={below}>
        <ReminderCard />
        <div className="tiles">
          <a className="tile" href={recipe ? `#/recette/${recipe.id}` : '#/repas'}>
            <Icon name="meal" size={20} />
            <span>Ce soir</span>
            <strong>{loaded ? tonight || 'À choisir' : '…'}</strong>
            <span className="clip">{recipe ? 'Voir la recette' : 'Voir la semaine'}</span>
          </a>
          <a className="tile" href="#/courses">
            <Icon name="basket" size={20} />
            <span>Courses</span>
            <strong>{left.length ? `${left.length} ${left.length > 1 ? 'articles' : 'article'}` : 'Liste vide'}</strong>
            <span className="clip">{left.map((i) => i.label).join(', ') || 'Ajouter un article'}</span>
          </a>
          <WeatherTile />
          <HouseTile />
        </div>
      </div>
      {opened && <TaskSheet key={opened.id} task={opened} onClose={() => setOpenId(null)} />}
      <Dock><VoiceButton /></Dock>
    </div>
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
