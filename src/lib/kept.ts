import { useState } from 'react'

/** Change à chaque ouverture : une application rouverte plus tard repart de l'affichage habituel. */
const opening = Date.now()

/**
 * Comme useState, mais retenu dans l'entrée d'historique de la page : un retour en arrière
 * retrouve l'affichage quitté, alors qu'un appui sur le menu repart de l'affichage habituel.
 */
export function useKept<T>(name: string, initial: T | (() => T)) {
  const [value, setValue] = useState<T>(() => {
    const kept = history.state
    if (kept?.opening === opening && name in kept) return kept[name]
    return initial instanceof Function ? initial() : initial
  })
  const keep = (next: T) => {
    const kept = history.state?.opening === opening ? history.state : { nav: history.state?.nav, opening }
    history.replaceState({ ...kept, [name]: next }, '')
    setValue(next)
  }
  return [value, keep] as const
}
