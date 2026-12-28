import { createClient, type RealtimeChannel } from '@supabase/supabase-js'
import type { Event, Holiday, HomeItem, HomeLog, Household, Meal, Member, Place, Recipe, ShoppingItem, Task, WorkItem } from './types'

const url = import.meta.env.VITE_SUPABASE_URL as string
const key = import.meta.env.VITE_SUPABASE_KEY as string
export const SESSION_KEY = 'mon-assistant-session'

export const supabase = createClient(url, key, {
  auth: { storageKey: SESSION_KEY, detectSessionInUrl: false },
  // En magasin, un réseau qui traîne doit être signalé vite plutôt que faire patienter.
  db: { retry: false },
  global: {
    fetch: (input, init) =>
      fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(10_000) }),
  },
})

/** La base n'a pas pu être jointe : rien n'a été lu ni enregistré. */
export class OfflineError extends Error {
  constructor() {
    super('Pas de réseau')
  }
}

type Result<T> = { data: T; error: { message: string; code?: string } | null; status: number }

export async function run<T>(request: PromiseLike<Result<T>>): Promise<T> {
  const { data, error, status } = await request
  if (!error) return data
  if (status === 0) throw new OfflineError()
  throw new Error(error.message)
}

export async function callFunction<T>(name: string, body: object, timeout = 20_000): Promise<T> {
  const { data } = await supabase.auth.getSession()
  let response: Response
  try {
    response = await fetch(`${url}/functions/v1/${name}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: key,
        ...(data.session && { Authorization: `Bearer ${data.session.access_token}` }),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    })
  } catch {
    throw new OfflineError()
  }
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error ?? 'Erreur du serveur, réessaie dans un instant')
  return result
}

export type Snapshot = {
  household: Household
  me: Member
  members: Member[]
  items: ShoppingItem[]
  tasks: Task[]
  events: Event[]
  recipes: Recipe[]
  meals: Meal[]
  holidays: Holiday[]
  homeItems: HomeItem[]
  homeLogs: HomeLog[]
  places: Place[]
  /** Vide pour tout autre que le responsable du foyer : la base ne montre rien. */
  workItems: WorkItem[]
}

/** Tout ce que l'accueil affiche. `null` : ce compte n'appartient plus à un foyer. */
export async function fetchSnapshot(userId: string): Promise<Snapshot | null> {
  const recent = new Date(Date.now() - 14 * 86_400_000).toISOString()
  const lastYear = new Date(Date.now() - 366 * 86_400_000).toISOString().slice(0, 10)
  const [households, members, items, tasks, events, recipes, meals, holidays, homeItems, homeLogs, places, workItems] = await Promise.all([
    run(supabase.from('households').select('id, name, backup_public_key, last_backup_at')),
    run(supabase.from('members').select('id, user_id, display_name, role').order('created_at')),
    run(supabase.from('shopping_items').select('*').is('deleted_at', null)),
    run(
      supabase.from('tasks').select('*').is('deleted_at', null)
        .or(`done_at.is.null,done_at.gt.${recent}`),
    ),
    run(supabase.from('events').select('*').is('deleted_at', null)
      .or(`starts_on.gt.${lastYear},repeat.eq.weekly`)),
    run(supabase.from('recipes').select('*').is('deleted_at', null)),
    // Le serveur rend 1000 lignes au plus : les plus récentes, soit plus de deux ans d'historique.
    run(supabase.from('meals').select('day, recipe_id, label').order('day', { ascending: false }).limit(1000)),
    run(supabase.from('school_holidays').select('starts_on, ends_on')),
    run(supabase.from('home_items').select('*').is('deleted_at', null)),
    run(supabase.from('home_logs').select('id, item_id, done_on, note, created_at').order('created_at', { ascending: false }).limit(1000)),
    run(supabase.from('weather_places').select('id, name, latitude, longitude, pinned_at, created_at')),
    run(supabase.from('work_items').select('*').is('deleted_at', null).or(`done_at.is.null,done_at.gt.${recent}`)),
  ])
  const me = (members as Member[]).find((m) => m.user_id === userId)
  if (!me || !households?.[0]) return null
  return {
    household: households[0] as Household,
    me,
    members: members as Member[],
    items: items as ShoppingItem[],
    tasks: tasks as Task[],
    events: events as Event[],
    recipes: recipes as Recipe[],
    meals: meals as Meal[],
    holidays: holidays as Holiday[],
    homeItems: homeItems as HomeItem[],
    homeLogs: homeLogs as HomeLog[],
    places: places as Place[],
    workItems: workItems as WorkItem[],
  }
}

export function onRemoteChange(callback: () => void, onStatus: (live: boolean) => void): RealtimeChannel {
  const channel = supabase.channel('foyer')
  for (const table of ['shopping_items', 'tasks', 'members', 'events', 'recipes', 'meals', 'home_items', 'home_logs', 'weather_places', 'work_items']) {
    channel.on('postgres_changes', { event: '*', schema: 'public', table }, callback)
  }
  return channel.subscribe((status) => onStatus(status === 'SUBSCRIBED'))
}
