import { useEffect, useRef, useState } from 'react'
import { today } from '../lib/calendar'
import { useAwake } from '../lib/device'
import { useHome } from '../lib/store'
import { shortTime } from '../lib/tasks'
import type { WorkItem, WorkKind } from '../lib/types'
import { previous } from '../lib/undo'
import { alertDays, alerts, alertText, countdown, duration, durations, isDeadline, tidyWork, workInfo, workKinds, workName, type WorkFields } from '../lib/work'
import { Choice } from './House'
import { Icon } from './Icon'
import { ReminderHint } from './Reminders'
import { Sheet } from './Sheet'

const isLate = (item: WorkItem) => !item.done_at && !!item.due_on && item.due_on < today()

/** `list` : par heure (« Ma journée », « À venir »), à cocher, ou dates limites avec le temps restant. */
export function WorkRow({ item, list, onOpen }: { item: WorkItem; list: 'day' | 'later' | 'check' | 'deadline' | 'over'; onOpen: () => void }) {
  const { workItems, online, toggleWork } = useHome()
  const hours = list === 'day' || list === 'later'
  const info = workInfo(item, workItems, hours)
  const tick = list === 'check' || list === 'deadline' || (list === 'over' && !!item.done_at)
  const soon = list === 'deadline' && Date.parse(item.due_on!) - Date.parse(today()) <= 3 * 86_400_000
  return (
    <li className={item.done_at ? 'done' : undefined}>
      {tick && (
        <button className="tick" disabled={!online} aria-pressed={!!item.done_at} aria-label={`Fait : ${item.title}`} onClick={() => toggleWork(item)}>
          <span className="box">{item.done_at && <Icon name="check" size={16} />}</span>
        </button>
      )}
      <button className="row" onClick={onOpen}>
        {hours && <span className="hour">{isDeadline(item) || !item.start_time ? '' : shortTime(item.start_time)}</span>}
        <span className="label">
          {item.title}
          {info && <span className={isLate(item) && tick ? 'due late' : 'due'}>{info}</span>}
        </span>
        {list === 'deadline'
          ? <span className={soon ? 'who document' : 'who task'}>{countdown(item.due_on!)}</span>
          : <span className={`who ${item.kind}`}>{workName[item.kind]}</span>}
      </button>
    </li>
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
          <input value={form.title} maxLength={120} required pattern=".*\S.*" autoComplete="off" placeholder={`Par exemple ${examples[kind]}`} onChange={(e) => set({ title: e.target.value })} />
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
            <label>Lieu ou lien (facultatif)<input value={form.place} maxLength={300} autoComplete="off" placeholder="Salle, adresse ou lien de visio" onChange={(e) => set({ place: e.target.value })} /></label>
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

const clock = (seconds: number) => {
  const pad = (n: number) => String(n).padStart(2, '0')
  const hours = Math.floor(seconds / 3600)
  return `${hours ? `${hours}:` : ''}${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`
}

/** Le minuteur se règle sur l'heure de fin : il reste juste même si le téléphone s'est endormi. */
export function FocusSheet({ item, onClose }: { item: WorkItem; onClose: () => void }) {
  const { workItems, online, toggleWork } = useHome()
  const awake = useAwake()
  const [end, setEnd] = useState(() => Date.now() + item.minutes * 60_000)
  /** Temps restant au moment de la pause, ou null. */
  const [paused, setPaused] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const rang = useRef(false)
  const left = Math.max(0, paused ?? end - now)
  const over = left === 0

  useEffect(() => {
    if (paused !== null || over) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [paused, over])
  useEffect(() => {
    if (!over || rang.current) return
    rang.current = true
    navigator.vibrate?.([300, 150, 300])
  }, [over])

  return (
    <Sheet title={over ? 'C’est fini, bravo' : 'Concentration'} onClose={onClose} guard={!over}>
      <div className="timer">
        <strong>{item.title}</strong>
        <span className="hint">{workInfo(item, workItems)}</span>
        <span className="left" role="timer">{clock(Math.ceil(left / 1000))}</span>
      </div>
      {!over && (
        <button className="soft" onClick={() => {
          const at = Date.now()
          setNow(at)
          if (paused === null) setPaused(Math.max(0, end - at))
          else { setEnd(at + paused); setPaused(null) }
        }}>{paused === null ? 'Pause' : 'Reprendre'}</button>
      )}
      <button className="primary big" disabled={!online} onClick={() => { onClose(); void toggleWork(item) }}>J’ai fini</button>
      <button className="quiet" onClick={onClose}>Arrêter sans terminer</button>
      {!over && <p className="hint">{awake ? 'L’écran reste allumé.' : 'Garde cet écran ouvert.'} Pour couper les autres applications, active « Ne pas déranger » sur ton téléphone.</p>}
    </Sheet>
  )
}
