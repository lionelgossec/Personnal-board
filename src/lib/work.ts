import { addDays, eventsOn, longDay } from './calendar'
import { dayLabel, lateSince, localDay, shortTime } from './tasks'
import type { Event, Holiday, WorkItem, WorkKind } from './types'

export type WorkFields = Pick<WorkItem, 'kind' | 'title' | 'due_on' | 'start_time' | 'end_time' | 'place' | 'alert' | 'minutes' | 'target_id' | 'alert_days' | 'waiting'>

export const workKinds: [WorkKind, string][] = [
  ['task', 'Tâche'], ['reminder', 'Rappel'], ['meeting', 'Rendez-vous'], ['focus', 'Concentration'], ['document', 'À rendre'], ['answer', 'Réponse'],
]
export const workName = Object.fromEntries(workKinds) as Record<WorkKind, string>

export const alerts: [WorkItem['alert'], string][] = [['none', 'Aucune'], ['quarter', '15 min avant'], ['hour', '1 h avant'], ['eve', 'La veille']]
export const alertDays: [number, string][] = [[7, '1 semaine avant'], [3, '3 jours avant'], [1, 'La veille'], [0, 'Le matin même']]
/** De quart d'heure en quart d'heure, jusqu'à 2 h. */
export const durations = [15, 30, 45, 60, 75, 90, 105, 120]
/** Ce que le volet d'Android propose pour « Ne pas déranger » : le quart d'heure jusqu'à 1 h, puis l'heure. Arrondi au-dessus. */
export const quietMinutes = (left: number) => {
  const step = left <= 60 ? 15 : 60
  return Math.max(1, Math.ceil(left / step)) * step
}

export const blankWork: WorkFields = {
  kind: 'task', title: '', due_on: null, start_time: null, end_time: null, place: '', alert: 'quarter',
  minutes: 90, target_id: null, alert_days: [3, 1, 0], waiting: true,
}

export function duration(minutes: number) {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return hours ? `${hours} h${rest ? ` ${String(rest).padStart(2, '0')}` : ''}` : `${rest} min`
}

/** Un document ou une réponse a une date limite ; le reste, un moment. */
export const isDeadline = (i: Pick<WorkItem, 'kind'>) => i.kind === 'document' || i.kind === 'answer'
const lasts = (i: WorkItem) => i.kind === 'meeting' || i.kind === 'focus'

const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
const toTime = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** Début et fin en minutes. Sans fin dite, un rendez-vous compte une heure. */
function span(i: Pick<WorkItem, 'start_time' | 'end_time'> & { kind?: WorkKind; minutes?: number }) {
  if (!i.start_time) return [0, 24 * 60]
  const start = toMinutes(i.start_time)
  return [start, i.kind === 'focus' ? start + i.minutes! : i.end_time ? toMinutes(i.end_time) : i.kind === 'reminder' ? start : start + 60]
}

const byMoment = (a: WorkItem, b: WorkItem) => {
  const key = (i: WorkItem) => `${i.due_on ?? '9999'} ${i.start_time ?? (isDeadline(i) ? '24' : '')}`
  return key(a).localeCompare(key(b)) || a.title.localeCompare(b.title, 'fr')
}

/** Les tuiles de l'onglet. Un rendez-vous ou un temps de concentration d'un jour passé n'est plus à faire. */
export function sortWork(items: WorkItem[], today = localDay(), now = '00:00') {
  const over = (i: WorkItem) => !!i.done_at || (lasts(i) && i.due_on! < today)
  const open = items.filter((i) => !over(i)).sort(byMoment)
  const recent = addDays(today, -14)
  return {
    focus: open.filter((i) => i.kind === 'focus'),
    // Une réunion d'aujourd'hui reste jusqu'à sa fin.
    meetings: open.filter((i) => i.kind === 'meeting' && (i.due_on! > today || span(i)[1] > toMinutes(now))),
    todo: open.filter((i) => !lasts(i)),
    over: items.filter((i) => over(i) && (i.done_at ? localDay(new Date(i.done_at)) : i.due_on!) >= recent)
      .sort((a, b) => (b.done_at ?? b.due_on!).localeCompare(a.done_at ?? a.due_on!)),
  }
}

/** Ce qui reste aujourd'hui à une heure dite, pour l'accueil. */
export const nextToday = (items: WorkItem[], now: string, today = localDay()) =>
  items.filter((i) => !i.done_at && i.kind !== 'task' && !isDeadline(i) && i.due_on === today && i.start_time && span(i)[1] >= toMinutes(now)).sort(byMoment)

/**
 * Le « À faire » du travail sur l'accueil : toutes les tâches, les rappels passés, ce qui est à rendre ou à répondre sous 3 jours.
 * Les rappels à venir aujourd'hui sont déjà dans la ligne « Travail » de la journée.
 */
export function homeWork(items: WorkItem[], now: string, today = localDay()) {
  const coming = nextToday(items, now, today)
  return sortWork(items, today).todo.filter((i) => !coming.includes(i) &&
    (i.kind === 'task' || i.due_on! <= (isDeadline(i) ? addDays(today, 3) : today)))
}

export function countdown(day: string, today = localDay()) {
  const gap = Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000)
  return gap < -1 ? `Retard ${-gap} j` : gap < 2 ? dayLabel(day, today) : `${gap} jours`
}

const lower = (text: string) => text[0].toLowerCase() + text.slice(1)
/** « vendredi 8 janvier », au milieu d'une phrase. */
export const inText = (day: string) => lower(longDay(day))

export const deadlineName = (i: Pick<WorkItem, 'kind' | 'waiting'>) =>
  i.kind === 'document' ? 'À rendre' : i.waiting ? 'Attendue' : 'À répondre'

const near = (day: string, today: string) => (day <= addDays(today, 1) ? dayLabel(day, today) : longDay(day))

/** La ligne sous le nom. */
export function workInfo(i: WorkItem, items: WorkItem[], today = localDay()) {
  const at = i.start_time ? ` à ${shortTime(i.start_time)}` : ''
  if (isDeadline(i)) {
    const planned = items.filter((f) => f.kind === 'focus' && f.target_id === i.id && !f.done_at && f.due_on! >= today).reduce((n, f) => n + f.minutes, 0)
    return `${deadlineName(i)} ${inText(i.due_on!)}${at}${planned ? `, ${duration(planned)} de prévu` : ''}`
  }
  if (i.kind === 'meeting') return [near(i.due_on!, today), i.end_time && `jusqu’à ${shortTime(i.end_time)}`, i.place].filter(Boolean).join(', ')
  if (i.kind === 'focus') {
    const target = items.find((t) => t.id === i.target_id)
    return `${near(i.due_on!, today)}, ${duration(i.minutes)}` + (target && target.title !== i.title ? `, pour ${target.title}` : '')
  }
  if (!i.due_on) return 'Sans date'
  return i.due_on < today ? `En retard ${lateSince(i.due_on, today)}` : dayLabel(i.due_on, today) + at
}

/** Quand les notifications arriveront, en toutes lettres. */
export function alertText(f: Pick<WorkItem, 'kind' | 'due_on' | 'start_time' | 'alert' | 'alert_days'>, now = new Date()) {
  const passed = `${localDay(now)} ${toTime(now.getHours() * 60 + now.getMinutes())}`
  if (!f.due_on) return f.kind === 'task' ? 'Sans date, elle reste dans « À faire », sans rappel.' : ''
  if (isDeadline(f)) {
    const days = [...f.alert_days].sort((a, b) => b - a).map((n) => addDays(f.due_on!, -n)).filter((d) => `${d} 08:00` > passed)
    return days.length ? `Rappel à 8 h : ${days.map(inText).join(', ')}.` : ''
  }
  if (f.kind === 'meeting' && f.alert === 'none') return ''
  if (f.kind === 'meeting' && f.alert === 'eve') return 'Rappel la veille à 18 h.'
  if (f.kind === 'task' || !f.start_time) return 'Rappel à 8 h ce jour-là.'
  if (f.kind === 'meeting') return f.alert === 'hour' ? 'Rappel une heure avant.' : 'Rappel 15 minutes avant.'
  return f.kind === 'focus' ? 'Rappel au moment de commencer.' : 'Rappel à cette heure-là.'
}

/** Ne garde que ce qui a un sens pour ce type. */
export function tidyWork(f: WorkFields): WorkFields {
  const meeting = f.kind === 'meeting'
  const start_time = f.due_on && f.kind !== 'task' && f.kind !== 'answer' && f.start_time ? shortTime(f.start_time) : null
  return {
    ...f, title: f.title.trim(), start_time,
    end_time: meeting && start_time && f.end_time ? shortTime(f.end_time) : null,
    place: meeting ? f.place.trim() : '',
    target_id: f.kind === 'focus' ? f.target_id : null,
  }
}

export type Suggestion =
  | { kind: 'focus'; key: string; item: WorkItem; day: string; start: string; end: string }
  | { kind: 'chase'; key: string; item: WorkItem }

const SLOT = 90
const STARTS = ['09:00', '10:00', '11:00', '14:00', '15:00', '16:00']

/**
 * Ce que l'assistant propose, une chose à la fois : de simples règles sur ce qui est noté, sans IA.
 * D'abord du temps pour un document à rendre sous 7 jours qui n'en a pas ; ensuite relancer une réponse en retard.
 * `events` : l'agenda du foyer, sans ce qui ne concerne que d'autres personnes.
 */
export function suggest(items: WorkItem[], events: Event[], holidays: Holiday[], refused: string[], today = localDay()): Suggestion | null {
  const open = items.filter((i) => !i.done_at).sort(byMoment)
  const busy = (day: string, start: number, end: number) =>
    [...open.filter((i) => lasts(i) && i.due_on === day), ...eventsOn(events, day, holidays).filter((e) => e.start_time)]
      .some((i) => { const [from, to] = span(i); return start < to && end > from })
  for (const item of open) {
    const key = `focus-${item.id}`
    if (item.kind !== 'document' || item.due_on! <= today || item.due_on! > addDays(today, 7) || refused.includes(key)) continue
    if (items.some((f) => f.kind === 'focus' && f.target_id === item.id)) continue
    for (let day = addDays(today, 1); day < item.due_on!; day = addDays(day, 1)) {
      if ([0, 6].includes(new Date(day).getUTCDay())) continue
      const start = STARTS.find((s) => !busy(day, toMinutes(s), toMinutes(s) + SLOT))
      if (start) return { kind: 'focus', key, item, day, start, end: toTime(toMinutes(start) + SLOT) }
    }
  }
  const late = open.find((i) => i.kind === 'answer' && i.waiting && i.due_on! < today && !refused.includes(`chase-${i.id}-${i.due_on}`))
  return late ? { kind: 'chase', key: `chase-${late.id}-${late.due_on}`, item: late } : null
}
