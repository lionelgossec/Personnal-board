import type { Member } from '../lib/types'

/** Le prénom et la couleur de la personne, seulement s'il y en a un : « Nous deux » est le cas courant, dit aux lecteurs d'écran. */
export function Who({ id, members }: { id: string | null; members: Member[] }) {
  const index = members.findIndex((m) => m.id === id)
  const name = members[index]?.display_name
  return name ? <span className={`who person p${index % 5}`}>{name}</span> : <span className="unseen">, pour nous deux</span>
}
