import { useState } from 'react'
import { toBuy } from '../lib/shopping'
import { useHome } from '../lib/store'
import { openTasks } from '../lib/tasks'
import type { Task } from '../lib/types'
import { ShoppingList } from '../ui/Shopping'
import { TaskRow, TaskSheet } from '../ui/Tasks'
import { TaskLists } from './Tasks'

/** Téléphone : l'essentiel, puis « Tout voir ». */
export function PhoneHome() {
  const { tasks, tasksLoaded, items, online } = useHome()
  const [editing, setEditing] = useState<Task | null>(null)
  const open = openTasks(tasks)
  const left = toBuy(items)
  return (
    <>
      <section className="card">
        <header className="card-head">
          <h2>À faire</h2>
          <a href="#/taches" aria-label="Voir toutes les tâches">Tout voir</a>
        </header>
        {!tasksLoaded
          ? <p className="empty">{online ? 'Chargement…' : 'Les tâches reviendront avec le réseau.'}</p>
          : open.length
            ? <ul className="rows">{open.slice(0, 4).map((t) => <TaskRow key={t.id} task={t} onEdit={setEditing} />)}</ul>
            : <p className="empty">Rien à faire. <a href="#/taches">Ajouter une tâche</a></p>}
      </section>
      <a className="tile" href="#/courses">
        <span>Courses</span>
        <strong>{left.length ? `${left.length} ${left.length > 1 ? 'articles' : 'article'}` : 'Liste vide'}</strong>
        <span className="clip">{left.map((i) => i.label).join(', ') || 'Ajouter un article'}</span>
      </a>
      {editing && <TaskSheet task={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

/** iPad et ordinateur : les deux listes côte à côte, utilisables directement. */
export function WideHome() {
  const { items } = useHome()
  const left = toBuy(items).length
  return (
    <div className="columns">
      <section><header className="card-head"><h2>À faire</h2></header><TaskLists compact /></section>
      <section>
        <header className="card-head"><h2>Courses</h2><span className="meta">{left} à acheter</span></header>
        <ShoppingList />
      </section>
    </div>
  )
}
