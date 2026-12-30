import type { Member, Repeat, Task } from './types'

/** Date locale au format AAAA-MM-JJ. */
export function localDay(date = new Date()) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function dayGap(from: string, to: string) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
}

const format = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('fr-FR', { ...options, timeZone: 'UTC' }).format(new Date(day))

export function dayLabel(day: string, today = localDay()) {
  const gap = dayGap(today, day)
  if (gap === 0) return 'Aujourd’hui'
  if (gap === 1) return 'Demain'
  if (gap === -1) return 'Hier'
  if (gap > 1 && gap < 7) {
    const name = format(day, { weekday: 'long' })
    return name[0].toUpperCase() + name.slice(1)
  }
  const sameYear = day.slice(0, 4) === today.slice(0, 4)
  return format(day, { day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) })
}

/** « depuis hier », « depuis 3 jours », « depuis janvier » : plus parlant qu'une date passée. */
export function lateSince(day: string, today = localDay()) {
  const gap = dayGap(day, today)
  if (gap <= 1) return 'depuis hier'
  if (gap < 14) return `depuis ${gap} jours`
  if (gap < 60) return `depuis ${Math.floor(gap / 7)} semaines`
  const sameYear = day.slice(0, 4) === today.slice(0, 4)
  return `depuis ${format(day, { month: 'long', ...(sameYear ? {} : { year: 'numeric' }) })}`
}

export function repeatLabel(repeat: Repeat, dueOn: string | null) {
  if (repeat === 'none' || !dueOn) return ''
  if (repeat === 'daily') return 'chaque jour'
  if (repeat === 'weekly') return `chaque ${format(dueOn, { weekday: 'long' })}`
  return repeat === 'monthly' ? 'chaque mois' : 'chaque année'
}

export const shortTime = (time: string) => time.slice(0, 5)

export function isOverdue(task: Task, now = new Date()) {
  if (!task.due_on || task.done_at) return false
  const today = localDay(now)
  if (task.due_on !== today) return task.due_on < today
  if (!task.due_time) return false
  const minutes = now.getHours() * 60 + now.getMinutes()
  const [hour, minute] = task.due_time.split(':').map(Number)
  return hour * 60 + minute < minutes
}

export function dueLabel(task: Task, now = new Date()) {
  if (!task.due_on) return 'Sans date'
  const today = localDay(now)
  const time = task.due_time ? ` à ${shortTime(task.due_time)}` : ''
  const day = !isOverdue(task, now) ? dayLabel(task.due_on, today) + time
    : task.due_on < today ? `En retard ${lateSince(task.due_on, today)}` : `En retard, aujourd’hui${time}`
  return [day, repeatLabel(task.repeat, task.due_on)].filter(Boolean).join(', ')
}

/** Date et heure d'abord, sans date à la fin ; à échéance égale, l'important passe devant. */
export function byUrgency(a: Task, b: Task) {
  const key = (t: Task) => `${t.due_on ?? '9999-99-99'} ${t.due_time ?? '24:00'}`
  if (a.due_on !== b.due_on) return key(a) < key(b) ? -1 : 1
  if (a.priority !== b.priority) return a.priority === 'high' ? -1 : 1
  return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : a.created_at < b.created_at ? -1 : 1
}

export const openTasks = (tasks: Task[]) => tasks.filter((t) => !t.done_at).sort(byUrgency)

export const doneTasks = (tasks: Task[]) =>
  tasks.filter((t) => t.done_at).sort((a, b) => (a.done_at! > b.done_at! ? -1 : 1))

type Assigned = { assignee_id?: string | null; also_ids?: string[] }

/** Les personnes concernées ; aucune = « Nous deux ». Des données gardées sur l'appareil peuvent dater d'avant `also_ids`. */
export const peopleOf = ({ assignee_id, also_ids }: Assigned) => (assignee_id ? [assignee_id, ...also_ids ?? []] : [])

export const assign = ([first = null, ...also_ids]: (string | null)[]) => ({ assignee_id: first, also_ids: also_ids as string[] })

/** Un appui ajoute ou retire une personne. « Nous deux » (null) remplace tout, et revient quand il ne reste personne. */
export function togglePerson(ids: string[], id: string | null, members: Member[]) {
  if (id === null) return []
  return members.map((m) => m.id).filter((m) => (m === id ? !ids.includes(m) : ids.includes(m)))
}

export const namesOf = (task: Assigned, members: Member[]) =>
  peopleOf(task).flatMap((id) => members.find((m) => m.id === id)?.display_name ?? [])

export const assigneeName = (task: Assigned, members: Member[]) => namesOf(task, members).join(', ') || 'Nous deux'

/** Filtre : une personne voit aussi ce qu'elle partage ; null = « Nous deux », undefined = tout. */
export const isFor = (task: Assigned, filter: string | null | undefined) =>
  filter === undefined || (filter === null ? !task.assignee_id : peopleOf(task).includes(filter))

/** À qui revient ce qu'on ajoute sans rien préciser : à soi. L'accès Foyer n'est personne, donc « Nous deux ». */
export const selfId = (me: Member) => (me.role === 'kiosk' ? null : me.id)
