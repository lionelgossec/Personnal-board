import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { authorizationId } from './lib/claude'
import { syncPush } from './lib/push'
import { dueHouse } from './lib/house'
import { goBack, keptScroll } from './lib/nav'
import { useHome, useStore } from './lib/store'
import { Agenda } from './pages/Agenda'
import { ClaudeConsent } from './pages/ClaudeConsent'
import { PhoneHome, WideHome } from './pages/Home'
import { House, houseOver } from './pages/House'
import { Login } from './pages/Login'
import { Meals } from './pages/Meals'
import { Cooking, cookingOver } from './pages/Cooking'
import { Settings } from './pages/Settings'
import { TaskLists } from './pages/Tasks'
import { Weather } from './pages/Weather'
import { Icon, type IconName } from './ui/Icon'
import { ShoppingList } from './ui/Shopping'
import { ToastArea } from './ui/Toast'

const pages: { path: string; name: string; icon: IconName }[] = [
  { path: '', name: 'Accueil', icon: 'home' },
  { path: 'agenda', name: 'Agenda', icon: 'calendar' },
  { path: 'courses', name: 'Courses', icon: 'basket' },
  { path: 'taches', name: 'Tâches', icon: 'tasks' },
  { path: 'repas', name: 'Repas', icon: 'meal' },
]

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
  } : {
    agenda: { title: 'Agenda', over: date, body: <Agenda /> },
    repas: { title: 'Repas', over: 'Un repas par soir, et vos recettes', body: <Meals tab="Semaine" /> },
    recettes: { title: 'Repas', over: 'Un repas par soir, et vos recettes', body: <Meals tab="Recettes" /> },
    historique: { title: 'Repas', over: 'Un repas par soir, et vos recettes', body: <Meals tab="Historique" /> },
    courses: { title: 'Courses', over: 'Liste commune · lisible sans réseau', body: <ShoppingList /> },
    taches: { title: 'Tâches', over: 'Pour l’un, pour l’autre ou pour vous deux', body: <TaskLists /> },
    meteo: { title: 'Météo', over: date, body: <Weather /> },
    maison: { title: 'Maison', over: houseOver(dueHouse(homeItems).length), body: <House /> },
    reglages: { title: 'Réglages', over: 'Mon Assistant', body: <Settings /> },
  }[path] ?? {
    title: kiosk ? date : `Bonjour ${me.display_name}`,
    over: kiosk ? me.display_name : date,
    body: roomy ? <WideHome /> : <PhoneHome />,
  }
  // Sur l'iPad partagé, le menu est caché : chaque page ramène à l'accueil.
  const tile = path === 'meteo' || path === 'maison'
  const back = !!cooking || path === 'reglages' || tile || (kiosk && wide && path !== '')
  const place = pages.find((p) => p.path === path)?.name ?? { recettes: 'Recettes', historique: 'Historique des repas' }[path] ?? page.title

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
            <button className="icon" aria-label="Retour" onClick={() => goBack(cooking ? '#/repas' : '#/')}><Icon name="back" /></button>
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
      <nav aria-label="Menu principal">
        {pages.map((p) => (
          <a key={p.path} href={`#/${p.path}`} aria-current={path === p.path || (p.path === '' && tile) || (p.path === 'repas' && (cooking || path === 'recettes' || path === 'historique')) ? 'page' : undefined}>
            <Icon name={p.icon} /><span>{p.name}</span>
          </a>
        ))}
      </nav>
    </div>
  )
}
