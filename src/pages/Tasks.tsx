import { useState } from 'react'
import { dueHouse } from '../lib/house'
import { useKept } from '../lib/kept'
import { useHome } from '../lib/store'
import { doneTasks, openTasks } from '../lib/tasks'
import type { Task } from '../lib/types'
import { AddForm } from '../ui/AddForm'
import { HouseTaskRow } from '../ui/House'
import { TaskRow, TaskSheet } from '../ui/Tasks'

export function TaskLists({ compact }: { compact?: boolean }) {
  const { tasks, homeItems, loaded, members, me, online, addTask, say } = useHome()
  // undefined : toutes ; null : « Nous deux ».
  const [filter, setFilter] = useKept<string | null | undefined>('filter', undefined)
  const [editing, setEditing] = useState<Task | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const shown = tasks.filter((t) => filter === undefined || t.assignee_id === filter)
  const house = dueHouse(homeItems).filter((i) => filter === undefined || i.assignee_id === filter)
  const open = openTasks(shown)
  const done = doneTasks(shown)
  const people = members.filter((m) => m.role !== 'kiosk')
  const toEdit = editing ?? tasks.find((t) => t.id === openId)
  const filters: [string | null | undefined, string][] = [
    [undefined, 'Toutes'], ...people.map((m): [string, string] => [m.id, m.display_name]), [null, 'Nous deux'],
  ]

  async function add(title: string) {
    const id = await addTask({ title, ...(filter ? { assignee_id: filter } : {}) })
    if (id && me.role !== 'kiosk') {
      say({ text: 'Tâche ajoutée', action: { label: 'Date, personne…', run: () => setOpenId(id) } })
    }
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
      <AddForm label="Ajouter une tâche" onAdd={add} disabled={!online} />
      {!loaded ? (
        <p className="empty">{online ? 'Chargement des tâches…' : 'Les tâches reviendront avec le réseau.'}</p>
      ) : (
        <>
          {open.length + house.length > 0
            ? (
              <ul className="card rows">
                {house.map((i) => <HouseTaskRow key={i.id} item={i} />)}
                {open.map((t) => <TaskRow key={t.id} task={t} onEdit={setEditing} />)}
              </ul>
            )
            : <p className="empty">Rien à faire ici.</p>}
          {!compact && done.length > 0 && (
            <details>
              <summary>Terminées depuis 14 jours ({done.length})</summary>
              <ul className="card rows">{done.map((t) => <TaskRow key={t.id} task={t} onEdit={setEditing} />)}</ul>
            </details>
          )}
        </>
      )}
      {toEdit && <TaskSheet key={toEdit.id} task={toEdit} onClose={() => { setEditing(null); setOpenId(null) }} />}
    </>
  )
}
