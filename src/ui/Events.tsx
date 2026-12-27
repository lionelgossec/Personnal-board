import { useState } from 'react'
import { eventHour, personName } from '../lib/calendar'
import { useHome, type EventPatch, type NewEvent } from '../lib/store'
import { shortTime } from '../lib/tasks'
import type { Event, Reminder } from '../lib/types'
import { PersonPicker } from './PersonPicker'
import { Sheet } from './Sheet'

export function EventRow({ event, onEdit }: { event: Event; onEdit: (event: Event) => void }) {
  const { members, me, online } = useHome()
  return (
    <li>
      <button className="row" disabled={!online || me.role === 'kiosk'} aria-label={`Modifier ${event.title}, ${eventHour(event)}`} onClick={() => onEdit(event)}>
        <span className="hour">{eventHour(event)}</span>
        <span className="label">
          {event.title}
          {event.end_time && <span className="due">Jusqu’à {shortTime(event.end_time)}</span>}
        </span>
        <span className="who">{personName(event.assignee_id, members)}</span>
      </button>
    </li>
  )
}

const reminders: [Reminder, string][] = [['none', 'Aucun'], ['hour', '1 h avant'], ['eve', 'La veille']]

export type EventDraft = NewEvent & { id?: string }

/** Création, modification, ou correction d'une proposition de l'assistant (`onSave`). */
export function EventSheet({ event, onClose, onSave }: { event: EventDraft; onClose: () => void; onSave?: (event: NewEvent) => void }) {
  const { addEvent, patchEvent, say } = useHome()
  const [form, setForm] = useState({
    title: event.title, assignee_id: event.assignee_id ?? null, starts_on: event.starts_on,
    start_time: event.start_time ? shortTime(event.start_time) : '',
    end_time: event.end_time ? shortTime(event.end_time) : '',
    reminder: event.reminder ?? ('hour' as Reminder),
  })
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }))

  function save() {
    const next: NewEvent = {
      ...form,
      title: form.title.trim(),
      start_time: form.start_time || null,
      end_time: (form.start_time && form.end_time) || null,
    }
    if (onSave) onSave(next)
    else if (!event.id) void addEvent(next).then((saved) => saved && say('Rendez-vous enregistré'))
    else {
      const before: EventPatch = {
        ...event,
        start_time: event.start_time && shortTime(event.start_time),
        end_time: event.end_time && shortTime(event.end_time),
      }
      const patch = Object.fromEntries(
        Object.entries(next).filter(([key, value]) => value !== before[key as keyof EventPatch]),
      )
      if (Object.keys(patch).length) void patchEvent(event.id, patch)
    }
    onClose()
  }

  return (
    <Sheet title={event.id ? 'Modifier le rendez-vous' : onSave ? 'Corriger le rendez-vous' : 'Nouveau rendez-vous'} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save() }}>
        <label>Rendez-vous<input value={form.title} maxLength={120} required pattern=".*\S.*" placeholder="Par exemple Coiffeur" autoComplete="off" onChange={(e) => set({ title: e.target.value })} /></label>
        <PersonPicker value={form.assignee_id} onChange={(assignee_id) => set({ assignee_id })} />
        <label>Date<input type="date" required value={form.starts_on} onChange={(e) => set({ starts_on: e.target.value })} /></label>
        <div className="pair even">
          <label>Début<input type="time" value={form.start_time} onChange={(e) => set({ start_time: e.target.value })} /></label>
          <label>Fin (facultatif)<input type="time" value={form.end_time} disabled={!form.start_time} onChange={(e) => set({ end_time: e.target.value })} /></label>
        </div>
        {!form.start_time && <p className="hint">Sans heure de début, il compte pour toute la journée.</p>}
        <fieldset>
          <legend>Rappel sur le téléphone</legend>
          <div className="chips">
            {reminders.map(([value, name]) => (
              <button type="button" key={value} aria-pressed={form.reminder === value} onClick={() => set({ reminder: value })}>
                {value === 'hour' && !form.start_time ? 'Le jour même' : name}
              </button>
            ))}
          </div>
        </fieldset>
        {form.reminder === 'eve' && <p className="hint">Rappel la veille à 18 h.</p>}
        {form.reminder === 'hour' && !form.start_time && <p className="hint">Rappel à 8 h ce jour-là.</p>}
        <button className="primary big">Enregistrer</button>
        {event.id && (
          <button type="button" className="danger" onClick={async () => {
            onClose()
            if (await patchEvent(event.id!, { deleted_at: new Date().toISOString() })) say('Rendez-vous mis à la corbeille')
          }}>Supprimer</button>
        )}
        <button type="button" className="quiet" onClick={onClose}>Annuler</button>
      </form>
    </Sheet>
  )
}
