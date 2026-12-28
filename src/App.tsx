import { useEffect, useState, useSyncExternalStore } from 'react'
import { authorizationId } from './lib/claude'
import { syncPush } from './lib/push'
import { dueHouse } from './lib/house'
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

function useWide() {
  const query = matchMedia('(min-width: 900px)')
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
  const { snapshot, toast, say } = useStore()
  return (
    <>
      {snapshot === undefined ? <p className="empty center">Ouverture…</p> : !snapshot ? <Login />
        : authorizationId ? <ClaudeConsent id={authorizationId} /> : <Shell />}
      <div className="toast-area" role="status">
        {toast && (
          <div className="toast">
            {toast.text}
            {toast.action && <button onClick={() => { toast.action!.run(); say(null) }}>{toast.action.label}</button>}
          </div>
        )}
      </div>
    </>
  )
}

/** Ouvre les réglages en notant, dans l'historique, qu'une page de l'application les précède. */
function openSettings() {
  location.hash = '#/reglages'
  history.replaceState({ inside: true }, '')
}

/** Quitte les réglages vers la page d'où l'on vient, ou vers l'accueil s'ils ont été ouverts directement. */
function leaveSettings() {
  if (history.state?.inside) history.back()
  else location.hash = '#/'
}

function Shell() {
  const { me, meals, recipes, homeItems, online, syncedAt } = useHome()
  const path = useHash()
  const wide = useWide()
  const now = useMinute()
  const kiosk = me.role === 'kiosk'
  const today = now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
  const date = today[0].toUpperCase() + today.slice(1)

  useEffect(() => {
    if (online && !kiosk) syncPush().catch(console.error)
  }, [online, kiosk])
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [path])

  const time = syncedAt &&
    new Date(syncedAt).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
  const status = online ? 'Tout est à jour' : 'Pas de réseau'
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
    over: `${kiosk ? me.display_name : date} · ${status}`,
    body: wide ? <WideHome /> : <PhoneHome />,
  }
  // Sur l'iPad partagé, le menu est caché : chaque page ramène à l'accueil.
  const tile = path === 'meteo' || path === 'maison'
  const back = tile || (kiosk && wide && path !== '')

  return (
    <div className={kiosk && wide ? 'shell bare' : 'shell'}>
      <main>
        <header className="top">
          <div><p>{page.over}</p><h1>{page.title}</h1></div>
          {cooking ? (
            <button className="icon" aria-label="Retour" onClick={() => { if (history.length > 1) history.back(); else location.hash = '#/repas' }}>
              <Icon name="back" />
            </button>
          ) : path === 'reglages' ? (
            <button className="icon" aria-label="Retour" onClick={leaveSettings}><Icon name="back" /></button>
          ) : back ? (
            <a className="icon" href="#/" aria-label="Retour à l’accueil"><Icon name="back" /></a>
          ) : (
            <button className="icon" aria-label="Réglages" onClick={openSettings}><Icon name="settings" /></button>
          )}
        </header>
        {!online && (
          <p className="offline" role="alert">
            <b>Pas de réseau.</b> {time ? `Courses du ${time}, en lecture seule.` : 'Les modifications sont bloquées.'}
          </p>
        )}
        {page.body}
      </main>
      <nav aria-label="Menu principal">
        {pages.map((p) => (
          <a key={p.path} href={`#/${p.path}`} aria-current={path === p.path || (p.path === '' && tile) || (p.path === 'repas' && (cooking || path === 'recettes' || path === 'historique')) ? 'page' : undefined}>
            <Icon name={p.icon} />{p.name}
          </a>
        ))}
      </nav>
    </div>
  )
}
