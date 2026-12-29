import { useState, type ReactNode } from 'react'
import { today } from '../lib/calendar'
import { useHome } from '../lib/store'
import { shortTime } from '../lib/tasks'
import type { WorkItem, WorkKind } from '../lib/types'
import { previous } from '../lib/undo'
import { alertDays, alerts, alertText, countdown, duration, durations, isDeadline, tidyWork, workInfo, workKinds, workName, type WorkFields } from '../lib/work'
import { Line } from './Field'
import { Choice } from './House'
import { Icon } from './Icon'
import { ReminderHint } from './Reminders'
import { Sheet } from './Sheet'

/** Le titre d'une tuile, avec son « + ». */
export function TileHead({ title, label, onAdd }: { title: string; label: string; onAdd: () => void }) {
  const { online } = useHome()
  return (
    <div className="card-head">
      <h2>{title}</h2>
      <button className="icon plus" disabled={!online} aria-label={label} onClick={onAdd}><Icon name="plus" /></button>
    </div>
  )
}

const isLate = (item: WorkItem) => !item.done_at && !!item.due_on && item.due_on < today()

/** Un rendez-vous ou une concentration commence par son heure ; le reste se coche. `home` : sur l'accueil, l'étiquette dit « Travail ». */
export function WorkRow({ item, home, total = 1, onOpen, children }: { item: WorkItem; home?: boolean; total?: number; onOpen: () => void; children?: ReactNode }) {
  const { workItems, online, toggleWork } = useHome()
  const lasts = item.kind === 'meeting' || item.kind === 'focus'
  const deadline = isDeadline(item) && !item.done_at
  const soon = deadline && Date.parse(item.due_on!) - Date.parse(today()) <= 3 * 86_400_000
  return (
    <li className={item.done_at ? 'done' : home ? 'work' : undefined}>
      {(!lasts || item.done_at) && (
        <button className="tick" disabled={!online} aria-pressed={!!item.done_at} aria-label={`Fait : ${item.title}`} onClick={() => toggleWork(item)}>
          <span className="box">{item.done_at && <Icon name="check" size={16} />}</span>
        </button>
      )}
      <button className="row" onClick={onOpen}>
        {lasts && !item.done_at && <span className="hour">{item.start_time ? shortTime(item.start_time) : 'Journée'}</span>}
        <span className="label">
          {item.title}
          <span className={isLate(item) && !lasts ? 'due late' : 'due'}>{workInfo(item, workItems)}{total > 1 && ` · ${total} au travail`}</span>
        </span>
        {home ? <span className="who focus">Travail</span> : deadline && <span className={soon ? 'who document' : 'who task'}>{countdown(item.due_on!)}</span>}
        {item.done_at && <span className={`who ${item.kind}`}>{workName[item.kind]}</span>}
      </button>
      {children}
    </li>
  )
}

/** Sur l'accueil, parmi les tâches du foyer : se coche et s'ouvre sur place. `total`, sur la première ligne : les autres sont peut-être masquées faute de place. */
export function WorkTodoRow({ item, total }: { item: WorkItem; total?: number }) {
  const [open, setOpen] = useState(false)
  return (
    <WorkRow home item={item} total={total} onOpen={() => setOpen(true)}>
      {open && <WorkForm item={item} start={item} onClose={() => setOpen(false)} />}
    </WorkRow>
  )
}

/** Sur l'accueil : une seule ligne, ce qui vient ensuite aujourd'hui. */
export function WorkHomeRow({ items: [next, ...rest] }: { items: WorkItem[] }) {
  if (!next) return null
  return (
    <li>
      <a className="row" href="#/travail">
        <span className="hour">{shortTime(next.start_time!)}</span>
        <span className="label">
          {next.title}
          {rest.length > 0 && <span className="due">Puis {rest.length} {rest.length > 1 ? 'autres' : 'autre'} au travail</span>}
        </span>
        <span className="who focus">Travail</span>
      </a>
    </li>
  )
}

const examples: Record<WorkKind, string> = {
  task: 'Mettre à jour le planning', reminder: 'Rappeler un client', meeting: 'Réunion de suivi',
  focus: 'Écrire le rapport', document: 'Rapport trimestriel', answer: 'Devis du fournisseur',
}
const doneText = (item: WorkItem) =>
  item.kind === 'document' ? 'C’est rendu' : item.kind === 'answer' ? (item.waiting ? 'Réponse reçue' : 'J’ai répondu') : 'C’est fait'

/** Création (`start` seul), modification (`item`), ou correction d'une proposition de l'assistant (`onSave`). */
export function WorkForm({ item, start, onClose, onSave, onFocus }: {
  item?: WorkItem; start: WorkFields; onClose: () => void; onSave?: (fields: WorkFields) => void; onFocus?: () => void
}) {
  const { workItems, online, addWork, patchWork, toggleWork, say } = useHome()
  const [form, setForm] = useState<WorkFields>(() => ({ ...start, start_time: start.start_time && shortTime(start.start_time), end_time: start.end_time && shortTime(start.end_time) }))
  const [refused, setRefused] = useState(false)
  const set = (change: Partial<WorkFields>) => setForm((f) => ({ ...f, ...change }))
  const { kind } = form
  const timed = kind === 'reminder' || kind === 'focus'
  const hint = alertText(form)
  const backwards = kind === 'meeting' && !!form.start_time && !!form.end_time && form.end_time <= form.start_time
  // Les documents encore à rendre, et celui déjà choisi même s'il est rendu.
  const documents = workItems.filter((d) => d.kind === 'document' && d.id !== item?.id && (!d.done_at || d.id === form.target_id))
  const lengths = [...new Set([...durations, form.minutes])].sort((a, b) => a - b)

  async function save() {
    if (backwards) return setRefused(true)
    const next = tidyWork(form)
    onClose()
    if (onSave) return onSave(next)
    if (!item) {
      if (await addWork(next)) say('Ajouté au travail')
      return
    }
    // On n'envoie que ce qui a changé, pour ne pas écraser une modification faite ailleurs.
    const before = { ...item, start_time: item.start_time && shortTime(item.start_time), end_time: item.end_time && shortTime(item.end_time) }
    const patch = Object.fromEntries(Object.entries(next).filter(([key, value]) => String(value) !== String(before[key as keyof WorkFields]))) as Partial<WorkFields>
    if (Object.keys(patch).length && await patchWork(item.id, patch)) {
      say({ text: 'Modifié', action: { label: 'Annuler', run: () => void patchWork(item.id, previous(item as Partial<WorkFields>, patch)) } })
    }
  }

  return (
    <Sheet title={item ? 'Modifier' : onSave ? 'Corriger' : 'Ajouter au travail'} onClose={onClose}>
      {item?.kind === 'focus' && !item.done_at && <button className="primary big" onClick={onFocus}>Démarrer maintenant</button>}
      {item && !item.done_at && item.kind !== 'meeting' && (
        <button className={item.kind === 'focus' ? 'soft' : 'primary big'} disabled={!online} onClick={() => { onClose(); void toggleWork(item) }}>{doneText(item)}</button>
      )}
      <form onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Choice legend="C’est quoi ?" options={workKinds} value={kind} onChange={(k) => set({
          kind: k,
          // Un rappel et un temps de concentration ont toujours une heure.
          ...((k === 'reminder' || k === 'focus') && { due_on: form.due_on ?? today(), start_time: form.start_time ?? '09:00' }),
        })} />
        <label>{kind === 'document' ? 'Document à rendre' : kind === 'answer' ? 'Réponse à quoi, ou de qui ?' : 'Nom'}
          <Line value={form.title} maxLength={120} required autoComplete="off" placeholder={`Par exemple ${examples[kind]}`} onValue={(title) => set({ title })} />
        </label>
        {kind === 'answer' && <Choice legend="Dans quel sens ?" options={[[true, 'J’attends la réponse'], [false, 'Je dois répondre']]} value={form.waiting} onChange={(waiting) => set({ waiting })} />}
        <label>{kind === 'task' ? 'Date (facultatif)' : kind === 'document' ? 'À rendre le' : kind === 'answer' ? 'Date limite' : 'Date'}
          <input type="date" required={kind !== 'task'} value={form.due_on ?? ''} onChange={(e) => set({ due_on: e.target.value || null })} />
        </label>
        {kind === 'meeting' ? (
          <>
            <div className="pair even">
              <label>Début<input type="time" value={form.start_time ?? ''} onChange={(e) => set({ start_time: e.target.value || null })} /></label>
              <label>Fin (facultatif)<input type="time" value={form.end_time ?? ''} disabled={!form.start_time} aria-invalid={backwards && refused} onChange={(e) => set({ end_time: e.target.value || null })} /></label>
            </div>
            {backwards && refused && <p className="error" role="alert">La fin doit être après le début.</p>}
            {!form.start_time && <p className="hint">Sans heure de début, il compte pour toute la journée.</p>}
            <label>Lieu ou lien (facultatif)<Line value={form.place} maxLength={300} autoComplete="off" placeholder="Salle, adresse ou lien de visio" onValue={(place) => set({ place })} /></label>
            {/^https?:\/\/\S+$/.test(form.place.trim()) && <a className="link" href={form.place.trim()} target="_blank" rel="noreferrer">Ouvrir le lien</a>}
            <Choice legend="Alerte" options={alerts} value={form.alert} onChange={(alert) => set({ alert })} />
          </>
        ) : (timed || kind === 'document') && (
          <label>{kind === 'focus' ? 'Début' : timed ? 'Heure' : 'Heure (facultatif)'}
            <input type="time" required={timed} value={form.start_time ?? ''} onChange={(e) => set({ start_time: e.target.value || null })} />
          </label>
        )}
        {kind === 'focus' && (
          <>
            <Choice legend="Pendant" options={lengths.map((n) => [n, duration(n)])} value={form.minutes} onChange={(minutes) => set({ minutes })} />
            {documents.length > 0 && (
              <Choice<string | null> legend="Pour quel document ?" options={[...documents.map((d): [string, string] => [d.id, d.title]), [null, 'Aucun']]} value={form.target_id} onChange={(target_id) => set({ target_id })} />
            )}
          </>
        )}
        {isDeadline(form) && (
          <fieldset>
            <legend>Alertes, plusieurs choix possibles</legend>
            <div className="chips">
              {alertDays.map(([n, name]) => {
                const on = form.alert_days.includes(n)
                return (
                  <button type="button" key={n} aria-pressed={on} onClick={() => set({ alert_days: alertDays.map(([d]) => d).filter((d) => (d === n ? !on : form.alert_days.includes(d))) })}>{name}</button>
                )
              })}
            </div>
          </fieldset>
        )}
        {hint && (form.due_on ? <ReminderHint>{hint}</ReminderHint> : <p className="hint">{hint}</p>)}
        {!hint && isDeadline(form) && form.due_on && <p className="hint">Aucune alerte à venir.</p>}
        <button className={item && !item.done_at && item.kind !== 'meeting' ? 'soft big' : 'primary big'} disabled={!online}>Enregistrer</button>
        {item?.done_at && <button type="button" className="soft" disabled={!online} onClick={() => { onClose(); void toggleWork(item) }}>Remettre à faire</button>}
        {item && (
          <button type="button" className="danger" disabled={!online} onClick={async () => {
            onClose()
            if (await patchWork(item.id, { deleted_at: new Date().toISOString() })) say('Mis à la corbeille')
          }}>Supprimer</button>
        )}
        <button type="button" className="quiet" onClick={onClose}>Annuler</button>
      </form>
    </Sheet>
  )
}

