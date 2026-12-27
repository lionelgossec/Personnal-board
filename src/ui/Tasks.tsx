import { useState } from 'react'
import { useHome, type TaskPatch } from '../lib/store'
import { assigneeName, dueLabel, isOverdue, localDay, shortTime } from '../lib/tasks'
import type { Repeat, Task } from '../lib/types'
import { Icon } from './Icon'
import { Sheet } from './Sheet'

export function TaskRow({ task, onEdit }: { task: Task; onEdit: (task: Task) => void }) {
  const { members, me, online, toggleTask } = useHome()
  const late = isOverdue(task)
  return (
    <li>
      <button className="row" aria-pressed={!!task.done_at} disabled={!online} onClick={() => toggleTask(task)}>
        <span className="box">{task.done_at && <Icon name="check" size={16} />}</span>
        <span className="label">
          {task.title}
          <span className={late ? 'due late' : 'due'}>
            {late && 'En retard · '}{task.priority === 'high' && !task.done_at && <b>Important · </b>}{dueLabel(task)}
            {task.repeat !== 'none' && <Icon name="repeat" size={14} />}
          </span>
        </span>
        <span className="who">{assigneeName(task, members)}</span>
      </button>
      {me.role !== 'kiosk' && online && (
        <button className="icon" aria-label={`Modifier ${task.title}`} onClick={() => onEdit(task)}>
          <Icon name="edit" size={18} />
        </button>
      )}
    </li>
  )
}

const repeats: [Repeat, string][] = [
  ['none', 'Jamais'], ['daily', 'Chaque jour'], ['weekly', 'Chaque semaine'],
  ['monthly', 'Chaque mois'], ['yearly', 'Chaque année'],
]

export function TaskSheet({ task, onClose }: { task: Task; onClose: () => void }) {
  const { members, patchTask, say } = useHome()
  const [form, setForm] = useState({
    title: task.title, notes: task.notes, assignee_id: task.assignee_id, priority: task.priority,
    due_on: task.due_on ?? '', due_time: task.due_time ? shortTime(task.due_time) : '', repeat: task.repeat,
  })
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }))

  function save() {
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
    if (Object.keys(patch).length) void patchTask(task.id, patch)
    onClose()
  }

  const people = [...members.filter((m) => m.role !== 'kiosk').map((m) => [m.id, m.display_name] as const), [null, 'Nous deux'] as const]
  return (
    <Sheet title="Modifier la tâche" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save() }}>
        <label>Tâche<input value={form.title} maxLength={120} required pattern=".*\S.*" onChange={(e) => set({ title: e.target.value })} /></label>
        <fieldset>
          <legend>Pour qui ?</legend>
          <div className="chips">
            {people.map(([id, name]) => (
              <button type="button" key={name + id} aria-pressed={form.assignee_id === id} onClick={() => set({ assignee_id: id })}>{name}</button>
            ))}
          </div>
        </fieldset>
        <div className="pair">
          <label>Date<input type="date" value={form.due_on} onChange={(e) => set({ due_on: e.target.value })} /></label>
          <label>Heure<input type="time" value={form.due_time} disabled={!form.due_on} onChange={(e) => set({ due_time: e.target.value })} /></label>
        </div>
        {form.due_on
          ? <p className="hint">Rappel {form.due_time ? `à ${form.due_time}` : 'à 8 h ce jour-là'}, si les notifications sont activées.</p>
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
