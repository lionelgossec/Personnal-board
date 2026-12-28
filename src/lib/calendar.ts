import { localDay, shortTime } from './tasks'
import type { Event, Holiday } from './types'

const format = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('fr-FR', { ...options, timeZone: 'UTC' }).format(new Date(day))
const capital = (text: string) => text[0].toUpperCase() + text.slice(1)

/** Calculs sur des dates seules, en UTC : ni fuseau, ni changement d'heure. */
export const addDays = (day: string, n: number) =>
  new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10)

/** Du lundi au dimanche. */
export function weekOf(day: string) {
  const monday = addDays(day, -((new Date(day).getUTCDay() + 6) % 7))
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i))
}

/** Cases du mois, avec des vides avant le 1er pour commencer un lundi. */
export function monthOf(day: string): (string | null)[] {
  const first = `${day.slice(0, 7)}-01`
  const days: string[] = []
  for (let d = first; d.slice(0, 7) === day.slice(0, 7); d = addDays(d, 1)) days.push(d)
  return [...Array((new Date(first).getUTCDay() + 6) % 7).fill(null), ...days]
}

/** Même jour du mois suivant ou précédent, ramené au dernier jour s'il n'existe pas. */
export function addMonths(day: string, n: number) {
  const [year, month, date] = day.split('-').map(Number)
  const last = new Date(Date.UTC(year, month + n, 0)).getUTCDate()
  return new Date(Date.UTC(year, month - 1 + n, Math.min(date, last))).toISOString().slice(0, 10)
}

const firstOfMonth = (text: string) => text.replace(/\b1 (?=[a-zéû])/, '1er ')
export const longDay = (day: string) =>
  capital(firstOfMonth(format(day, { weekday: 'long', day: 'numeric', month: 'long' })))
export const dayMonth = (day: string) => firstOfMonth(format(day, { day: 'numeric', month: 'long' }))
export const fullDay = (day: string) => firstOfMonth(format(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))
export const weekday = (day: string) => capital(format(day, { weekday: 'long' }))
export const shortDay = (day: string) => weekday(day).slice(0, 3)
export const monthName = (day: string) => capital(format(day, { month: 'long', year: 'numeric' }))

/** Même règle que `private.occurs_on` dans la base, qui décide des rappels. */
export function occursOn(e: Event, day: string, holidays: Holiday[]) {
  if (e.repeat !== 'weekly') return e.starts_on === day
  return day >= e.starts_on && (Date.parse(day) - Date.parse(e.starts_on)) % (7 * 86_400_000) === 0
    && (!e.repeat_until || day <= e.repeat_until)
    && !e.skipped_on.includes(day)
    && !(e.skip_holidays && holidays.some((h) => h.starts_on <= day && day <= h.ends_on))
}

/** La journée entière d'abord, puis par heure. */
export const eventsOn = (events: Event[], day: string, holidays: Holiday[]) =>
  events.filter((e) => occursOn(e, day, holidays))
    .sort((a, b) => ((a.start_time ?? '') < (b.start_time ?? '') ? -1 : 1))

export const eventHour = (event: Pick<Event, 'start_time'>) =>
  event.start_time ? shortTime(event.start_time) : 'Journée'

export const today = () => localDay()

/** « 1er janvier » : quand le budget mensuel repart. */
export const firstOfNextMonth = (day = today()) => dayMonth(`${addMonths(`${day.slice(0, 7)}-01`, 1)}`)
