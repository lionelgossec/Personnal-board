import { useState } from 'react'
import { useHome, type TaskPatch } from '../lib/store'
import { assigneeName, dueLabel, isOverdue, localDay, shortTime } from '../lib/tasks'
import type { Repeat, Task } from '../lib/types'
import { previous } from '../lib/undo'
import { Icon } from './Icon'
import { PersonPicker } from './PersonPicker'
import { ReminderHint } from './Reminders'
import { Sheet } from './Sheet'
import { Who } from './Who'

/** La case coche, le texte ouvre : la même règle partout, sauf pour les courses et la cuisine. */
export function TaskRow({ task, onOpen }: { task: Task; onOpen: (task: Task) => void }) {
  const { members, me, online, toggleTask } = useHome()
  return (
    <li className={task.done_at ? 'done' : undefined}>
      <button className="tick" aria-label={`Fait : ${task.title}`} aria-pressed={!!task.done_at} disabled={!online} onClick={() => toggleTask(task)}>
        <span className="box">{task.done_at && <Icon name="check" size={16} />}</span>
      </button>
      <button className="row" disabled={!online && me.role !== 'kiosk'} onClick={() => onOpen(task)}>
        <span className="label">
          {task.title}
          <span className={isOverdue(task) ? 'due late' : 'due'}>
            {task.priority === 'high' && !task.done_at && <b>Important · </b>}{dueLabel(task)}
            {task.notes.trim() && <><Icon name="note" size={14} /><span className="unseen">, avec une note</span></>}
          </span>
        </span>
        <Who id={task.assignee_id} members={members} />
      </button>
    </li>
  )
}

/** Sur l'accès Foyer, la fiche se lit sans se modifier. */
export function TaskSheet({ task, onClose }: { task: Task; onClose: () => void }) {
  const { me, members } = useHome()
  if (me.role !== 'kiosk') return <TaskForm task={task} onClose={onClose} />
  return (
    <Sheet title={task.title} onClose={onClose}>
      <div className="card">
        <dl className="facts">
          <div><dt>Pour</dt><dd>{assigneeName(task, members)}</dd></div>
          <div><dt>Quand</dt><dd>{dueLabel(task)}</dd></div>
        </dl>
        {task.notes.trim() && <p className="lines">{task.notes}</p>}
      </div>
      <button className="quiet" onClick={onClose}>Fermer</button>
    </Sheet>
  )
}

const repeats: [Repeat, string][] = [
  ['none', 'Jamais'], ['daily', 'Chaque jour'], ['weekly', 'Chaque semaine'],
  ['monthly', 'Chaque mois'], ['yearly', 'Chaque année'],
]

function TaskForm({ task, onClose }: { task: Task; onClose: () => void }) {
  const { patchTask, say } = useHome()
  const [form, setForm] = useState({
    title: task.title, notes: task.notes, assignee_id: task.assignee_id, priority: task.priority,
    due_on: task.due_on ?? '', due_time: task.due_time ? shortTime(task.due_time) : '', repeat: task.repeat,
  })
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }))

  async function save() {
    const next: TaskPatch = {
      ...form,
      title: form.title.trim(),
      due_on: form.due_on || null,
      // Heure et répétition n'ont de sens qu'avec une date.
      due_time: (form.due_on && form.due_time) || null,
      repeat: form.due_on ? form.repeat : 'none',
    }
    // On n'envoie que ce qui a changé, pour ne pas écraser une modification faite ailleurs.
    const before: TaskPatch = { ...task, due_time: task.due_time && shortTime(task.due_time) }
    const patch = Object.fromEntries(
      Object.entries(next).filter(([key, value]) => value !== before[key as keyof TaskPatch]),
    )
    onClose()
    if (Object.keys(patch).length && await patchTask(task.id, patch)) {
      say({ text: 'Tâche modifiée', action: { label: 'Annuler', run: () => void patchTask(task.id, previous(task as TaskPatch, patch)) } })
    }
  }

  return (
    <Sheet title="Modifier la tâche" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save() }}>
        <label>Tâche<input value={form.title} maxLength={120} required pattern=".*\S.*" onChange={(e) => set({ title: e.target.value })} /></label>
        <PersonPicker value={form.assignee_id} onChange={(assignee_id) => set({ assignee_id })} />
        <div className="pair">
          <label>Date<input type="date" value={form.due_on} onChange={(e) => set({ due_on: e.target.value })} /></label>
          <label>Heure<input type="time" value={form.due_time} disabled={!form.due_on} onChange={(e) => set({ due_time: e.target.value })} /></label>
        </div>
        {form.due_on
          ? <ReminderHint>{`Rappel ${form.due_time ? `à ${form.due_time}` : 'à 8 h ce jour-là'}.`}</ReminderHint>
          : <button type="button" className="quiet left" onClick={() => set({ due_on: localDay() })}>Mettre à aujourd’hui</button>}
        <label>Répéter
          <select value={form.due_on ? form.repeat : 'none'} disabled={!form.due_on} onChange={(e) => set({ repeat: e.target.value as Repeat })}>
            {repeats.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </label>
        <label className="switch">Important
          <input type="checkbox" checked={form.priority === 'high'} onChange={(e) => set({ priority: e.target.checked ? 'high' : 'normal' })} />
        </label>
        <label>Notes<textarea rows={3} maxLength={2000} value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
        <p className="hint">Visible par tout le foyer. N’écris ni mot de passe ni donnée bancaire.</p>
        <button className="primary big">Enregistrer</button>
        <button type="button" className="danger" onClick={async () => {
          onClose()
          if (await patchTask(task.id, { deleted_at: new Date().toISOString() })) say('Tâche mise à la corbeille')
        }}>Supprimer</button>
        <button type="button" className="quiet" onClick={onClose}>Annuler</button>
      </form>
    </Sheet>
  )
}
