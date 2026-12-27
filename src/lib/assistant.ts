import { longDay } from './calendar'
import { itemKey } from './meals'
import type { NewEvent, NewItem, TaskPatch } from './store'
import { dayLabel } from './tasks'
import type { Member } from './types'

export type Heard = {
  kind: 'event' | 'shopping' | 'task'
  title: string
  quantity: string
  date: string | null
  time: string | null
  end_time: string | null
  person: string
}

export type Proposal =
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

export function describe(proposal: Proposal, members: Member[]) {
  const forWhom = (id: string | null | undefined) =>
    `pour ${members.find((m) => m.id === id)?.display_name ?? 'vous deux'}`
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
