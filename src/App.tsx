import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { authorizationId } from './lib/claude'
import { syncPush } from './lib/push'
import { dueHouse } from './lib/house'
import { goBack, keptScroll, replaceHash } from './lib/nav'
import { useHome, useStore } from './lib/store'
import { Agenda } from './pages/Agenda'
import { ClaudeConsent } from './pages/ClaudeConsent'
import { PhoneHome, WideHome } from './pages/Home'
import { House, houseOver } from './pages/House'
import { Login } from './pages/Login'
import { Meals } from './pages/Meals'
import { Quick } from './pages/Quick'
import { Cooking, cookingOver } from './pages/Cooking'
import { Settings } from './pages/Settings'
import { TaskLists } from './pages/Tasks'
import { Weather } from './pages/Weather'
import { Work } from './pages/Work'
import { Icon } from './ui/Icon'
import { Menu, type Tab } from './ui/Menu'
import { ShoppingList } from './ui/Shopping'
import { ToastArea } from './ui/Toast'

const pages: Tab[] = [
  { path: '', name: 'Accueil', icon: 'home' },
  { path: 'agenda', name: 'Agenda', icon: 'calendar' },
  { path: 'courses', name: 'Courses', icon: 'basket' },
  { path: 'taches', name: 'Tâches', icon: 'tasks' },
  { path: 'repas', name: 'Repas', icon: 'meal' },
  { path: 'maison', name: 'Maison', icon: 'wrench' },
]
const workTab: Tab = { path: 'travail', name: 'Travail', icon: 'briefcase' }

function useHash() {
  return useSyncExternalStore(
    (changed) => {
      window.addEventListener('hashchange', changed)
      return () => window.removeEventListener('hashchange', changed)
    },
    () => location.hash.replace(/^#\/?/, ''),
  )
}

function useWide(from: number) {
  const query = matchMedia(`(min-width: ${from}px)`)
  return useSyncExternalStore(
    (changed) => {
      query.addEventListener('change', changed)
      return () => query.removeEventListener('change', changed)
    },
    () => query.matches,
  )
}

/** L'heure courante, pour que la date et les retards restent justes sur un iPad jamais fermé. */
function useMinute() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

export function App() {
  const { snapshot } = useStore()
  return (
    <>
      {snapshot === undefined ? <p className="empty center">Ouverture…</p> : !snapshot ? <Login />
        : authorizationId ? <ClaudeConsent id={authorizationId} /> : <Shell />}
      <ToastArea />
    </>
  )
}

function Shell() {
  const { me, meals, recipes, homeItems, online, syncedAt } = useHome()
  const path = useHash()
  const wide = useWide(900)
  const roomy = useWide(700)
  const heading = useRef<HTMLHeadingElement>(null)
  const now = useMinute()
  const kiosk = me.role === 'kiosk'
  // L'espace de travail n'existe que pour le responsable du foyer ; la base le garantit de son côté.
  const tabs = me.role === 'owner' ? [...pages, workTab] : pages
  const today = now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
  const date = today[0].toUpperCase() + today.slice(1)

  useEffect(() => {
    if (online && !kiosk) syncPush().catch(console.error)
  }, [online, kiosk])
  // Un retour retrouve sa place dans la page ; une nouvelle page commence en haut.
  useLayoutEffect(() => { window.scrollTo(0, keptScroll()) }, [path])

  const time = syncedAt &&
    new Date(syncedAt).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
  const cooking = path.startsWith('recette/') ? path.slice('recette/'.length) : null
  const page = cooking ? {
    title: recipes.find((r) => r.id === cooking)?.name ?? 'Recette',
    over: cookingOver(cooking, meals),
    body: <Cooking key={cooking} id={cooking} />,
  } : ({
    agenda: { title: 'Agenda', over: date, body: <Agenda /> },
    repas: { title: 'Repas', over: 'Un repas par soir, et vos recettes', body: <Meals tab="Semaine" /> },
    recettes: { title: 'Repas', over: 'Un repas par soir, et vos recettes', body: <Meals tab="Recettes" /> },
    historique: { title: 'Repas', over: 'Un repas par soir, et vos recettes', body: <Meals tab="Historique" /> },
    courses: { title: 'Courses', over: 'Liste commune · lisible sans réseau', body: <ShoppingList /> },
    taches: { title: 'Tâches', over: 'Pour l’un, pour l’autre ou pour vous deux', body: <TaskLists /> },
    meteo: { title: 'Météo', over: date, body: <Weather /> },
    maison: { title: 'Maison', over: houseOver(dueHouse(homeItems).length), body: <House /> },
    ...(me.role === 'owner' && { travail: { title: 'Travail', over: 'Visible par toi seul', body: <Work /> } }),
    // Les deux raccourcis de l'icône : écrire, ou parler tout de suite.
    ajouter: { title: 'Ajouter', over: 'Écris ou parle, puis range', body: <Quick /> },
    parler: { title: 'Ajouter', over: 'Écris ou parle, puis range', body: <Quick talk /> },
    reglages: { title: 'Réglages', over: 'Mon Assistant', body: <Settings /> },
  } as Record<string, { title: string; over: string; body: ReactNode }>)[path] ?? {
    title: kiosk ? date : `Bonjour ${me.display_name}`,
    over: kiosk ? me.display_name : date,
    body: roomy ? <WideHome /> : <PhoneHome />,
  }
  // Sur l'iPad partagé, le menu est caché : chaque page ramène à l'accueil.
  // Ouvert par une icône, parfois plusieurs fois de suite : « Retour » mène à l'accueil, pas au même écran.
  const quick = path === 'ajouter' || path === 'parler'
  const back = !!cooking || path === 'reglages' || path === 'meteo' || quick || (kiosk && wide && path !== '')
  // L'onglet allumé : la météo se lit depuis l'accueil, les recettes et l'historique depuis les repas.
  const tab = path === 'meteo' ? '' : cooking || path === 'recettes' || path === 'historique' ? 'repas' : path
  const place = tabs.find((p) => p.path === path)?.name ?? { recettes: 'Recettes', historique: 'Historique des repas' }[path] ?? page.title

  useEffect(() => {
    document.title = path ? `${place} · Mon Assistant` : 'Mon Assistant'
  }, [path, place])
  // Dire où l'on est arrivé : le titre prend la main, sauf à l'ouverture et entre deux vues d'une même page.
  const shown = useRef(page.title)
  useEffect(() => {
    if (shown.current !== page.title && !document.querySelector('dialog[open]')) heading.current?.focus({ preventScroll: true })
    shown.current = page.title
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path])

  return (
    <div className={kiosk && wide ? 'shell bare' : 'shell'}>
      <main className={(!path || cooking) && roomy ? 'full' : undefined}>
        <header className="top">
          <div><p>{page.over}</p><h1 ref={heading} tabIndex={-1}>{page.title}</h1></div>
          {back ? (
            <button className="icon" aria-label="Retour" onClick={() => (quick ? replaceHash('#/') : goBack(cooking ? '#/repas' : '#/'))}><Icon name="back" /></button>
          ) : (
            <a className="icon" href="#/reglages" aria-label="Réglages"><Icon name="settings" /></a>
          )}
        </header>
        {!online && (
          <p className="offline" role="alert">
            <b>Pas de réseau.</b> {time ? `Affichage du ${time}, en lecture seule.` : 'Les modifications sont bloquées.'}
          </p>
        )}
        {page.body}
      </main>
      <Menu tabs={tabs} current={tab} />
    </div>
  )
}
