import { assign, dayLabel, lateSince, localDay, peopleOf } from './tasks'
import type { HomeCategory, HomeItem, HomeLog, Repeat } from './types'

export const categories: [HomeCategory, string][] = [
  ['upkeep', 'Entretien'], ['pool', 'Piscine'], ['garden', 'Jardin'], ['works', 'Travaux'], ['equipment', 'Équipements'],
]
export const categoryName = Object.fromEntries(categories) as Record<HomeCategory, string>

export const progresses: [HomeItem['progress'], string][] = [['idea', 'Idée'], ['doing', 'En cours'], ['done', 'Terminé']]

export const rhythms: [HomeItem['every_months'], string][] = [
  [null, 'Une seule fois'], [1, 'Chaque mois'], [3, 'Tous les 3 mois'], [6, 'Tous les 6 mois'], [12, 'Chaque année'],
]
export const rhythmName = (every: HomeItem['every_months']) => rhythms.find(([value]) => value === every)![1]

/** L'échéance la plus proche d'abord ; sans échéance, par nom. */
export const byDue = (a: HomeItem, b: HomeItem) =>
  (a.due_on ?? '9999').localeCompare(b.due_on ?? '9999') || a.title.localeCompare(b.title, 'fr')

/** Fait une fois pour toutes : plus d'échéance, et rien de prévu ensuite. Un équipement reste une fiche à garder. */
export function isFinished(item: HomeItem, logs: HomeLog[]) {
  if (item.due_on || item.category === 'equipment') return false
  return item.category === 'works' ? item.progress === 'done' : logs.some((l) => l.item_id === item.id)
}

/** Le rythme d'une tâche, dit avec ceux de la maison. */
export const monthsOf = (repeat: Repeat): HomeItem['every_months'] => (repeat === 'monthly' ? 1 : repeat === 'yearly' ? 12 : null)

/** Une fiche redevient une tâche si rien ne s'y perd : ni historique, ni garantie, ni rythme inconnu des tâches. */
export const canBeTask = (item: HomeItem, logs: HomeLog[]) =>
  !item.warranty_until && item.every_months !== 3 && item.every_months !== 6 && !logs.some((l) => l.item_id === item.id)

export const asTask = ({ title, notes, due_on, every_months, ...item }: HomeItem) => ({
  title, notes, ...assign(peopleOf(item)), due_on, repeat: (every_months === 1 ? 'monthly' : every_months === 12 ? 'yearly' : 'none') as Repeat,
})

/** Ce qui est à faire aujourd'hui ou en retard : affiché aussi parmi les tâches. */
export const dueHouse = (items: HomeItem[], today = localDay()) =>
  items.filter((i) => i.due_on && i.due_on <= today).sort(byDue)

export const logsOf = (item: HomeItem, logs: HomeLog[]) =>
  logs.filter((l) => l.item_id === item.id).sort((a, b) => (a.created_at > b.created_at ? -1 : 1))

export const dueText = (due: string, today = localDay()) =>
  due < today ? `En retard ${lateSince(due, today)}` : dayLabel(due, today)

/** La ligne sous le nom de la fiche. */
export function houseInfo(item: HomeItem, logs: HomeLog[], today = localDay()) {
  if (item.due_on) {
    const day = dueText(item.due_on, today)
    return item.every_months ? `${day}, ${rhythmName(item.every_months).toLowerCase()}` : day
  }
  if (item.category === 'works') return progresses.find(([value]) => value === item.progress)![1]
  if (item.category === 'equipment' && item.warranty_until) {
    return `${item.warranty_until < today ? 'Garantie finie depuis le' : 'Garantie jusqu’au'} ${longDate(item.warranty_until)}`
  }
  const last = logsOf(item, logs)[0]
  return last ? `Fait le ${longDate(last.done_on)}` : 'Sans échéance'
}

export const longDate = (day: string) =>
  new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(day))
