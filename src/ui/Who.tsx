import { peopleOf } from '../lib/tasks'
import type { Member, Task } from '../lib/types'

/** Prénom et couleur de chaque personne, seulement s'il y en a : « Nous deux » est le cas courant, dit aux lecteurs d'écran. */
export function Who({ item, members }: { item: Pick<Task, 'assignee_id' | 'also_ids'>; members: Member[] }) {
  const people = peopleOf(item).flatMap((id) => {
    const index = members.findIndex((m) => m.id === id)
    return index < 0 ? [] : [{ id, name: members[index].display_name, index }]
  })
  if (!people.length) return <span className="unseen">, pour nous deux</span>
  return (
    <span className={people.length > 1 ? 'who several' : 'who'}>
      {people.map(({ id, name, index }) => <span key={id} className={`person p${index % 5}`}>{name}</span>)}
    </span>
  )
}
