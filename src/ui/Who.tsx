import type { Member } from '../lib/types'

/** Le prénom, seulement s'il y en a un : « Nous deux » est le cas courant, dit aux lecteurs d'écran. */
export function Who({ id, members }: { id: string | null; members: Member[] }) {
  const name = members.find((m) => m.id === id)?.display_name
  return name ? <span className="who">{name}</span> : <span className="unseen">, pour nous deux</span>
}
