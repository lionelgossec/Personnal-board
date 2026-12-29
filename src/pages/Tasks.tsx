import { useState } from 'react'
import { dueHouse } from '../lib/house'
import { remember, remembered } from '../lib/device'
import { useHome } from '../lib/store'
import { doneTasks, localDay, openTasks, selfId } from '../lib/tasks'
import { homeWork } from '../lib/work'
import { addDays } from '../lib/calendar'
import { AddForm } from '../ui/AddForm'
import { HouseTaskRow } from '../ui/House'
import { Icon } from '../ui/Icon'
import { TaskRow, TaskSheet } from '../ui/Tasks'
import { WorkTodoRow } from '../ui/Work'

export function TaskLists({ compact }: { compact?: boolean }) {
  const { tasks, homeItems, workItems, loaded, members, me, online, addTask, patchTask } = useHome()
  // undefined : toutes ; null : « Nous deux ». Retenu sur l'appareil ; l'accueil large montre toujours tout.
  const [chosen, setChosen] = useState(() => remembered('filtre'))
  const filter = compact || !chosen ? undefined : chosen === 'deux' ? null : members.some((m) => m.id === chosen) ? chosen : undefined
  const setFilter = (id: string | null | undefined) => {
    const next = id === undefined ? null : id ?? 'deux'
    remember('filtre', next)
    setChosen(next)
  }
  const [openId, setOpenId] = useState<string | null>(null)
  /** Ouvrir la tâche avec « Maison » déjà choisi. */
  const [toHouse, setToHouse] = useState(false)
  /** La tâche qu'on vient d'ajouter, à compléter d'un appui. */
  const [freshId, setFreshId] = useState<string | null>(null)
  const shown = tasks.filter((t) => filter === undefined || t.assignee_id === filter)
  const house = dueHouse(homeItems).filter((i) => filter === undefined || i.assignee_id === filter)
  const open = openTasks(shown)
  // Le travail ne se montre que sur l'accueil, à son propriétaire.
  const work = compact ? homeWork(workItems, new Date().toTimeString().slice(0, 5)) : []
  const done = doneTasks(shown)
  const people = members.filter((m) => m.role !== 'kiosk')
  const toOpen = tasks.find((t) => t.id === openId)
  const fresh = tasks.find((t) => t.id === freshId && !t.done_at)
  const whom: [string | null, string][] = [...people.map((m): [string, string] => [m.id, m.display_name]), [null, 'Nous deux']]
  const filters: [string | null | undefined, string][] = [[undefined, 'Toutes'], ...whom]

  async function add(title: string) {
    const id = await addTask({ title, assignee_id: filter === undefined ? selfId(me) : filter })
    if (id && me.role !== 'kiosk') setFreshId(id)
    return id
  }

  return (
    <>
      {!compact && (
        <div className="chips" role="group" aria-label="Filtrer les tâches">
          {filters.map(([id, name]) => (
            <button key={name + id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{name}</button>
          ))}
        </div>
      )}
      <AddForm docked label="Ajouter une tâche" onAdd={add} disabled={!online}>
        {fresh && (
          <div className="fresh">
            <p role="status"><b>Ajoutée : {fresh.title}</b></p>
            <button type="button" className="icon" aria-label="Terminé" onClick={() => setFreshId(null)}><Icon name="close" size={20} /></button>
            <div className="chips" role="group" aria-label="Compléter la tâche">
              {[['Aujourd’hui', localDay()], ['Demain', addDays(localDay(), 1)]].map(([name, due_on]) => (
                <button type="button" key={name} aria-pressed={fresh.due_on === due_on} disabled={!online}
                  onClick={() => patchTask(fresh.id, { due_on: fresh.due_on === due_on ? null : due_on })}>{name}</button>
              ))}
              <button type="button" onClick={() => { setToHouse(true); setOpenId(fresh.id); setFreshId(null) }}>Maison…</button>
              {whom.map(([id, name]) => (
                <button type="button" key={name + id} aria-pressed={fresh.assignee_id === id} disabled={!online}
                  onClick={() => patchTask(fresh.id, { assignee_id: id })}>{name}</button>
              ))}
              <button type="button" onClick={() => { setOpenId(fresh.id); setFreshId(null) }}>Plus…</button>
            </div>
          </div>
        )}
      </AddForm>
      {!loaded ? (
        <p className="empty">{online ? 'Chargement des tâches…' : 'Les tâches reviendront avec le réseau.'}</p>
      ) : (
        <>
          {open.length + house.length + work.length > 0
            ? (
              <ul className="card rows">
                {house.map((i) => <HouseTaskRow key={i.id} item={i} />)}
                {work.map((i) => <WorkTodoRow key={i.id} item={i} />)}
                {open.map((t) => <TaskRow key={t.id} task={t} onOpen={(task) => setOpenId(task.id)} />)}
              </ul>
            )
            : <p className="empty">Rien à faire ici.</p>}
          {done.length > 0 && (
            <details>
              <summary>Terminées depuis 14 jours ({done.length})</summary>
              <ul className="card rows">{done.map((t) => <TaskRow key={t.id} task={t} onOpen={(task) => setOpenId(task.id)} />)}</ul>
            </details>
          )}
        </>
      )}
      {toOpen && <TaskSheet key={toOpen.id} task={toOpen} toHouse={toHouse} onClose={() => { setOpenId(null); setToHouse(false) }} />}
    </>
  )
}
