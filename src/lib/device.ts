import { useEffect, useRef, useState } from 'react'

/** Ce que l'appareil retient, effacé à la déconnexion. Un stockage refusé n'empêche rien. */
const PREFIX = 'mon-assistant-'

export function remembered(name: string) {
  try {
    return localStorage.getItem(PREFIX + name)
  } catch {
    return null
  }
}

export function remember(name: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(PREFIX + name)
    else localStorage.setItem(PREFIX + name, value)
  } catch {
    // Le choix vaut pour cette fois.
  }
}

export function forgetDevice() {
  for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key)
}

/** Garde à un bloc sa dernière hauteur pendant le chargement, pour que la page ne bouge pas. */
export function useReserved(name: string, ready: boolean, first: number) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const height = ref.current && String(ref.current.offsetHeight)
    if (ready && height && remembered(`hauteur-${name}`) !== height) remember(`hauteur-${name}`, height)
  })
  return { ref, style: ready ? undefined : { minHeight: Number(remembered(`hauteur-${name}`)) || first } }
}

/** Garde l'écran allumé tant que l'écran qui l'appelle est ouvert. Le navigateur l'annule quand on change d'application. */
export function useAwake() {
  const [awake, setAwake] = useState(false)
  useEffect(() => {
    let lock: WakeLockSentinel | undefined
    let left = false
    async function ask() {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return
      try {
        const next = await navigator.wakeLock.request('screen')
        if (left) return void next.release()
        lock = next
        setAwake(true)
      } catch {
        setAwake(false) // Refusé, par exemple batterie faible : l'écran suit son réglage habituel.
      }
    }
    void ask()
    document.addEventListener('visibilitychange', ask)
    return () => {
      left = true
      document.removeEventListener('visibilitychange', ask)
      void lock?.release()
    }
  }, [])
  return awake
}
