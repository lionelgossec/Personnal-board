import { useEffect, useState, useSyncExternalStore } from 'react'
import { syncPush } from './lib/push'
import { useHome, useStore } from './lib/store'
import { PhoneHome, WideHome } from './pages/Home'
import { Login } from './pages/Login'
import { Settings } from './pages/Settings'
import { TaskLists } from './pages/Tasks'
import { Icon, type IconName } from './ui/Icon'
import { ShoppingList } from './ui/Shopping'

const pages: { path: string; name: string; icon: IconName }[] = [
  { path: '', name: 'Accueil', icon: 'home' },
  { path: 'courses', name: 'Courses', icon: 'basket' },
  { path: 'taches', name: 'Tâches', icon: 'tasks' },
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
      {snapshot === undefined ? <p className="empty center">Ouverture…</p> : snapshot ? <Shell /> : <Login />}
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

function Shell() {
  const { me, online, syncedAt } = useHome()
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
  const page = {
    courses: { title: 'Courses', over: 'Liste commune · lisible sans réseau', body: <ShoppingList /> },
    taches: { title: 'Tâches', over: 'Pour l’un, pour l’autre ou pour vous deux', body: <TaskLists /> },
    reglages: { title: 'Réglages', over: 'Mon Assistant', body: <Settings /> },
  }[path] ?? {
    title: kiosk ? date : `Bonjour ${me.display_name}`,
    over: `${kiosk ? me.display_name : date} · ${status}`,
    body: wide ? <WideHome /> : <PhoneHome />,
  }
  const settings = path === 'reglages'

  return (
    <div className={kiosk && wide ? 'shell bare' : 'shell'}>
      <main>
        <header className="top">
          <div><p>{page.over}</p><h1>{page.title}</h1></div>
          <a className="icon" href={settings ? '#/' : '#/reglages'} aria-label={settings ? 'Retour à l’accueil' : 'Réglages'}>
            <Icon name={settings ? 'back' : 'settings'} />
          </a>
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
          <a key={p.path} href={`#/${p.path}`} aria-current={path === p.path ? 'page' : undefined}>
            <Icon name={p.icon} />{p.name}
          </a>
        ))}
      </nav>
    </div>
  )
}
