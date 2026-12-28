import { dayLabel, lateSince, localDay } from './tasks'
import type { HomeCategory, HomeItem, HomeLog } from './types'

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
