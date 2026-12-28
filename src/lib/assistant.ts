import { longDay } from './calendar'
import { itemKey } from './meals'
import type { NewEvent, NewItem, TaskPatch } from './store'
import { dayLabel } from './tasks'
import type { Member, WorkItem } from './types'
import { alertDays, blankWork, duration, isDeadline, workName, type WorkFields } from './work'

export type Heard = {
  kind: 'event' | 'shopping' | 'task'
  title: string
  quantity: string
  date: string | null
  time: string | null
  end_time: string | null
  person: string
}

/** Dicté depuis l'onglet Travail. */
export type HeardWork = Pick<WorkItem, 'kind' | 'title' | 'end_time' | 'minutes' | 'place' | 'alert_days' | 'waiting'> & { date: string | null; time: string | null }

export type Proposal =
  | { kind: 'work'; work: WorkFields }
  | { kind: 'shopping'; items: NewItem[] }
  | { kind: 'event'; event: NewEvent }
  | { kind: 'task'; task: TaskPatch & { title: string } }

/** Le serveur rend « moi », « nous » ou un prénom : les membres ne lui sont pas transmis. */
function whose(person: string, fallback: string | null, me: Member, members: Member[]) {
  const adults = members.filter((m) => m.role !== 'kiosk')
  const key = itemKey(person)
  if (key === 'moi') return me.role === 'kiosk' ? null : me.id
  if (key === 'nou' || key === 'nous') return null
  return adults.find((m) => itemKey(m.display_name) === key)?.id ?? fallback
}

export function toProposals(heard: Heard[], me: Member, members: Member[]): Proposal[] {
  const items = heard.filter((h) => h.kind === 'shopping').map((h) => ({ label: h.title, quantity: h.quantity }))
  const proposals: Proposal[] = []
  for (const h of heard) {
    if (h.kind === 'event') {
      proposals.push({
        kind: 'event',
        event: {
          title: h.title, starts_on: h.date!, start_time: h.time, end_time: h.end_time, reminder: 'hour',
          // Sans précision, un rendez-vous est pour la personne qui parle.
          assignee_id: whose(h.person, me.role === 'kiosk' ? null : me.id, me, members),
        },
      })
    } else if (h.kind === 'task') {
      proposals.push({
        kind: 'task',
        task: { title: h.title, due_on: h.date, due_time: h.time, assignee_id: whose(h.person, null, me, members) },
      })
    }
  }
  return items.length ? [...proposals, { kind: 'shopping', items }] : proposals
}

export const toWork = (heard: HeardWork[]): Proposal[] =>
  heard.map(({ date, time, ...rest }) => ({ kind: 'work', work: { ...blankWork, ...rest, due_on: date, start_time: time } }))

export function describe(proposal: Proposal, members: Member[]) {
  const forWhom = (id: string | null | undefined) =>
    `pour ${members.find((m) => m.id === id)?.display_name ?? 'vous deux'}`
  if (proposal.kind === 'work') {
    const { work } = proposal
    const alerts = alertDays.filter(([n]) => work.alert_days.includes(n)).map(([, name]) => name.toLowerCase())
    return {
      kind: work.kind === 'answer' ? (work.waiting ? 'Réponse attendue' : 'Réponse à donner') : workName[work.kind],
      title: work.title,
      info: [
        work.due_on ? longDay(work.due_on) + (work.start_time ? ` à ${work.start_time}` : '') : 'Sans date',
        work.end_time && `jusqu’à ${work.end_time}`, work.kind === 'focus' && duration(work.minutes), work.place,
        isDeadline(work) && alerts.length > 0 && `alertes : ${alerts.join(', ')}`,
      ].filter(Boolean).join(', '),
    }
  }
  if (proposal.kind === 'shopping') {
    const n = proposal.items.length
    return {
      kind: 'Courses',
      title: proposal.items.map((i) => (i.quantity ? `${i.label} (${i.quantity})` : i.label)).join(', '),
      info: `${n} ${n > 1 ? 'articles' : 'article'} à ajouter`,
    }
  }
  if (proposal.kind === 'event') {
    const { event } = proposal
    const hours = event.start_time ? ` à ${event.start_time}${event.end_time ? `, jusqu’à ${event.end_time}` : ''}` : ', toute la journée'
    return { kind: 'Rendez-vous', title: event.title, info: `${longDay(event.starts_on)}${hours}, ${forWhom(event.assignee_id)}` }
  }
  const { task } = proposal
  const due = task.due_on ? `${dayLabel(task.due_on)}${task.due_time ? ` à ${task.due_time}` : ''}` : 'Sans date'
  return { kind: 'Tâche', title: task.title, info: `${due}, ${forWhom(task.assignee_id)}` }
}
