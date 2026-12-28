import { useState } from 'react'
import { eventHour, longDay, weekday } from '../lib/calendar'
import { useHome, type EventPatch, type NewEvent } from '../lib/store'
import { selfId, shortTime } from '../lib/tasks'
import type { Event, Reminder } from '../lib/types'
import { previous } from '../lib/undo'
import { Line } from './Field'
import { PersonPicker } from './PersonPicker'
import { ReminderHint } from './Reminders'
import { Sheet } from './Sheet'
import { Who } from './Who'

export function EventRow({ event, past, onEdit }: { event: Event; /** Déjà fini : l'accueil le retire en premier s'il manque de place. */ past?: boolean; onEdit: (event: Event) => void }) {
  const { members, me, online } = useHome()
  return (
    <li className={past ? 'past' : undefined}>
      <button className="row" disabled={!online || me.role === 'kiosk'} onClick={() => onEdit(event)}>
        <span className="hour">{eventHour(event)}</span>
        <span className="label">
          {event.title}
          {(event.end_time || event.repeat === 'weekly') && (
            <span className="due">
              {[event.end_time && `Jusqu’à ${shortTime(event.end_time)}`, event.repeat === 'weekly' && 'Chaque semaine'].filter(Boolean).join(' · ')}
            </span>
          )}
        </span>
        <Who id={event.assignee_id} members={members} />
      </button>
    </li>
  )
}

const reminders: [Reminder, string][] = [['none', 'Aucun'], ['hour', '1 h avant'], ['eve', 'La veille']]

export type EventDraft = NewEvent & { id?: string; /** Le jour touché, pour un rendez-vous répété. */ day?: string }

/** Création, modification, ou correction d'une proposition de l'assistant (`onSave`). */
export function EventSheet({ event, onClose, onSave }: { event: EventDraft; onClose: () => void; onSave?: (event: NewEvent) => void }) {
  const { me, addEvent, patchEvent, say, holidays } = useHome()
  const [form, setForm] = useState({
    title: event.title, assignee_id: event.assignee_id === undefined ? selfId(me) : event.assignee_id, starts_on: event.starts_on,
    start_time: event.start_time ? shortTime(event.start_time) : '',
    end_time: event.end_time ? shortTime(event.end_time) : '',
    reminder: event.reminder ?? ('hour' as Reminder),
    repeat: event.repeat ?? ('none' as Event['repeat']),
    repeat_until: event.repeat_until ?? '',
    skip_holidays: event.skip_holidays ?? false,
  })
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }))

  const backwards = !!form.start_time && !!form.end_time && form.end_time <= form.start_time
  const [refused, setRefused] = useState(false)
  // Une heure après le début, sans dépasser minuit.
  const later = form.start_time < '23' ? `${String(Number(form.start_time.slice(0, 2)) + 1).padStart(2, '0')}${form.start_time.slice(2)}` : '23:59'

  const weekly = form.repeat === 'weekly'
  const dayName = form.starts_on ? weekday(form.starts_on).toLowerCase() : 'semaine'
  const remove = async (patch: EventPatch, done: string) => {
    onClose()
    if (await patchEvent(event.id!, patch)) say(done)
  }

  async function save() {
    if (backwards) return setRefused(true)
    const next: NewEvent = {
      ...form,
      title: form.title.trim(),
      start_time: form.start_time || null,
      end_time: (form.start_time && form.end_time) || null,
      repeat_until: (weekly && form.repeat_until) || null,
      skip_holidays: weekly && form.skip_holidays,
    }
    onClose()
    if (onSave) onSave(next)
    else if (!event.id) {
      if (await addEvent(next)) say('Rendez-vous enregistré')
    } else {
      const before: EventPatch = {
        ...event,
        start_time: event.start_time && shortTime(event.start_time),
        end_time: event.end_time && shortTime(event.end_time),
      }
      const patch = Object.fromEntries(
        Object.entries(next).filter(([key, value]) => value !== before[key as keyof EventPatch]),
      )
      const id = event.id
      if (Object.keys(patch).length && await patchEvent(id, patch)) {
        say({ text: 'Rendez-vous modifié', action: { label: 'Annuler', run: () => void patchEvent(id, previous(event as EventPatch, patch)) } })
      }
    }
  }

  return (
    <Sheet title={event.id ? 'Modifier le rendez-vous' : onSave ? 'Corriger le rendez-vous' : 'Nouveau rendez-vous'} onClose={onClose} typing={!event.id && !onSave}>
      <form onSubmit={(e) => { e.preventDefault(); void save() }}>
        <label>Rendez-vous<Line value={form.title} maxLength={120} required placeholder="Par exemple Coiffeur" autoComplete="off" onValue={(title) => set({ title })} /></label>
        <PersonPicker value={form.assignee_id} onChange={(assignee_id) => set({ assignee_id })} />
        <label>{weekly ? 'À partir du' : 'Date'}<input type="date" required value={form.starts_on} onChange={(e) => set({ starts_on: e.target.value })} /></label>
        <div className="pair even">
          <label>Début<input type="time" value={form.start_time} onChange={(e) => set({ start_time: e.target.value })} /></label>
          <label>Fin (facultatif)<input type="time" value={form.end_time} disabled={!form.start_time} aria-invalid={backwards && refused} onChange={(e) => set({ end_time: e.target.value })} /></label>
        </div>
        {backwards && refused && (
          <div className="notice" role="alert">
            <p className="error">La fin doit être après le début.</p>
            <button type="button" className="quiet left" onClick={() => set({ end_time: later })}>Mettre {later}</button>
          </div>
        )}
        {!form.start_time && <p className="hint">Sans heure de début, il compte pour toute la journée.</p>}
        <fieldset>
          <legend>Répétition</legend>
          <div className="chips">
            <button type="button" aria-pressed={!weekly} onClick={() => set({ repeat: 'none' })}>Une seule fois</button>
            <button type="button" aria-pressed={weekly} onClick={() => set({ repeat: 'weekly' })}>Chaque {dayName}</button>
            {weekly && holidays.length > 0 && (
              <button type="button" aria-pressed={form.skip_holidays} onClick={() => set({ skip_holidays: !form.skip_holidays })}>Pause pendant les vacances scolaires</button>
            )}
          </div>
        </fieldset>
        {weekly && <label>Dernier jour (facultatif)<input type="date" min={form.starts_on} value={form.repeat_until} onChange={(e) => set({ repeat_until: e.target.value })} /></label>}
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
        {form.reminder !== 'none' && (
          <ReminderHint>{form.reminder === 'eve' ? 'Rappel la veille à 18 h.' : form.start_time ? 'Rappel une heure avant.' : 'Rappel à 8 h ce jour-là.'}</ReminderHint>
        )}
        <button className="primary big">Enregistrer</button>
        {event.id && event.repeat === 'weekly' && event.day && (
          <button type="button" className="soft" onClick={() => remove({ skipped_on: [...event.skipped_on ?? [], event.day!] }, 'Retiré ce jour-là seulement')}>
            Retirer seulement le {longDay(event.day).toLowerCase()}
          </button>
        )}
        {event.id && (
          <button type="button" className="danger" onClick={() => remove({ deleted_at: new Date().toISOString() }, 'Rendez-vous mis à la corbeille')}>
            {event.repeat === 'weekly' ? 'Supprimer toutes les fois' : 'Supprimer'}
          </button>
        )}
        <button type="button" className="quiet" onClick={onClose}>Annuler</button>
      </form>
    </Sheet>
  )
}
