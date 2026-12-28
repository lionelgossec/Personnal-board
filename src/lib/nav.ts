/** Suivi de la navigation : savoir si une page de l'application précède, et où l'on en était dans la page. */
type Step = { inside: boolean; id: string }

const scrolls = new Map<string, number>()
let replacing: Step | undefined

const step = (): Step | undefined => history.state?.nav
const tag = (nav: Step) => history.replaceState({ ...history.state, nav }, '')

/** À lancer avant l'affichage : cette écoute doit passer avant celle de l'écran. */
export function startNavigation() {
  history.scrollRestoration = 'manual'
  if (!step()) tag({ inside: false, id: crypto.randomUUID() })
  let id = step()!.id
  window.addEventListener('scroll', () => scrolls.set(id, window.scrollY), { passive: true })
  window.addEventListener('hashchange', () => {
    if (!step()) tag({ inside: replacing?.inside ?? true, id: crypto.randomUUID() })
    replacing = undefined
    id = step()!.id
  })
}

/** La position quittée si l'on revient sur cette page, sinon le haut. */
export const keptScroll = () => scrolls.get(step()?.id ?? '') ?? 0

/** Change de vue sans ajouter d'étape au retour. */
export function replaceHash(hash: string) {
  replacing = step()
  location.replace(hash)
}

/** Vers la page d'où l'on vient, ou vers `fallback` si la page a été ouverte directement. */
export function goBack(fallback = '#/') {
  if (step()?.inside) history.back()
  else location.hash = fallback
}
