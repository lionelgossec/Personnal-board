import type { Session } from '@supabase/supabase-js'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { fetchSnapshot, OfflineError, onRemoteChange, run, SESSION_KEY, supabase, type Snapshot } from './api'
import { forgetDevice } from './device'
import { asTask } from './house'
import type { Draft } from './recipes'
import { dayLabel } from './tasks'
import type { Event, HomeItem, Meal, Place, Recipe, ShoppingItem, Task, WorkItem } from './types'
import type { City } from './weather'
import type { WorkFields } from './work'

const CACHE_KEY = 'mon-assistant-courses'
type Cache = { snapshot: Snapshot; at: number }

// Seules les courses (et la dernière météo) sont lisibles sans réseau : le reste ne reste pas sur l'appareil.
const notCached = { tasks: [], events: [], recipes: [], meals: [], holidays: [], homeItems: [], homeLogs: [], workItems: [] }

function readCache(): Cache | null {
  try {
    const cache: Cache | null = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null')
    // Une copie faite par une version précédente ne connaît pas les listes ajoutées depuis.
    return cache && { ...cache, snapshot: { ...cache.snapshot, places: cache.snapshot.places ?? [], ...notCached } }
  } catch {
    return null
  }
}

function writeCache(snapshot: Snapshot) {
  const cache: Cache = { snapshot: { ...snapshot, ...notCached }, at: Date.now() }
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache))
  } catch {
    // Stockage plein ou refusé : l'application marche, sans la lecture hors réseau.
  }
}

export type Toast = { text: string; action?: { label: string; run: () => void } }
export type ItemPatch = Partial<Pick<ShoppingItem, 'label' | 'quantity' | 'done_at' | 'deleted_at'>>
export type TaskPatch = Partial<
  Pick<Task, 'title' | 'notes' | 'assignee_id' | 'also_ids' | 'priority' | 'due_on' | 'due_time' | 'repeat' | 'done_at' | 'last_done_at' | 'deleted_at'>
>

export type EventPatch = Partial<Pick<Event, 'title' | 'assignee_id' | 'also_ids' | 'starts_on' | 'start_time' | 'end_time' | 'reminder' | 'repeat' | 'repeat_until' | 'skip_holidays' | 'skipped_on' | 'deleted_at'>>
export type NewEvent = EventPatch & Pick<Event, 'title' | 'starts_on'>
export type RecipePatch = Partial<Pick<Recipe, 'name' | 'ingredients' | 'instructions' | 'deleted_at'>>
export type HouseFields = Pick<HomeItem, 'category' | 'title' | 'notes' | 'assignee_id' | 'also_ids' | 'due_on' | 'every_months' | 'progress' | 'warranty_until'>
export type WorkPatch = Partial<WorkFields & Pick<WorkItem, 'done_at' | 'deleted_at'>>
export type NewItem = Pick<ShoppingItem, 'label' | 'quantity'>

type Store = {
  /** undefined : ouverture en cours ; null : personne n'est connecté. */
  snapshot: Snapshot | null | undefined
  online: boolean
  /** Date des données affichées. */
  syncedAt: number | null
  loaded: boolean
  toast: Toast | null
  say: (toast: Toast | string | null) => void
  refresh: () => Promise<void>
  /** Lance une modification ; en cas d'échec, l'affichage revient à l'état réel. */
  attempt: (action: () => Promise<unknown>) => Promise<boolean>
  addItems: (items: NewItem[]) => Promise<boolean>
  patchItems: (ids: string[], patch: ItemPatch) => Promise<boolean>
  addTask: (task: TaskPatch & { title: string }) => Promise<string | null>
  patchTask: (id: string, patch: TaskPatch) => Promise<boolean>
  toggleTask: (task: Task) => Promise<void>
  addEvent: (event: NewEvent) => Promise<boolean>
  patchEvent: (id: string, patch: EventPatch) => Promise<boolean>
  addRecipe: (recipe: Pick<Recipe, 'name' | 'ingredients' | 'instructions'>) => Promise<boolean>
  patchRecipe: (id: string, patch: RecipePatch) => Promise<boolean>
  setMeal: (meal: Meal) => Promise<boolean>
  /** Garde des recettes et place chacune à son soir. */
  keepRecipes: (drafts: Draft[]) => Promise<boolean>
  addHouse: (fields: HouseFields) => Promise<boolean>
  patchHouse: (id: string, patch: Partial<HouseFields> & { deleted_at?: string }) => Promise<boolean>
  /** « C'est fait » : note le passage et calcule la prochaine échéance. */
  completeHouse: (item: HomeItem, note?: string, ended?: boolean) => Promise<void>
  /** Range une tâche dans la maison, ou l'inverse. */
  taskToHouse: (task: Task, fields: HouseFields) => Promise<void>
  houseToTask: (item: HomeItem) => Promise<void>
  addWork: (fields: WorkFields) => Promise<boolean>
  patchWork: (id: string, patch: WorkPatch) => Promise<boolean>
  toggleWork: (item: WorkItem) => Promise<void>
  addPlace: (city: City) => Promise<string | null>
  pinPlace: (id: string) => Promise<boolean>
  dropPlace: (id: string) => Promise<boolean>
  signOut: () => Promise<void>
}

const Context = createContext<Store | null>(null)

export function useStore() {
  return useContext(Context)!
}

/** Variante pour les écrans affichés une fois connecté. */
export function useHome() {
  const store = useStore()
  return { ...store, ...store.snapshot! }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const cached = useRef(localStorage.getItem(SESSION_KEY) ? readCache() : null)
  const [snapshot, setSnapshot] = useState<Snapshot | null | undefined>(cached.current?.snapshot)
  const [syncedAt, setSyncedAt] = useState(cached.current?.at ?? null)
  const [loaded, setLoaded] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const [userId, setUserId] = useState<string | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const user = useRef<string | null>(null)
  const pending = useRef(0)
  const generation = useRef(0)

  const say = useCallback((next: Toast | string | null) => {
    setToast(typeof next === 'string' ? { text: next } : next)
  }, [])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), toast.action ? 10_000 : 5000)
    return () => clearTimeout(timer)
  }, [toast])

  const forget = useCallback(() => {
    generation.current++
    user.current = null
    forgetDevice()
    setUserId(null)
    setLoaded(false)
    setSyncedAt(null)
    setSnapshot(null)
  }, [])

  const refresh = useCallback(async () => {
    const id = user.current
    // Une modification est en route : on relira juste après elle.
    if (!id || pending.current) return
    const mine = ++generation.current
    try {
      const next = await fetchSnapshot(id)
      if (mine !== generation.current) return
      if (!next) {
        await supabase.auth.signOut({ scope: 'local' })
        forget()
        say('Cet accès a été retiré du foyer')
        return
      }
      setSnapshot(next)
      setLoaded(true)
      setSyncedAt(Date.now())
      setOnline(true)
      writeCache(next)
    } catch (error) {
      if (mine !== generation.current) return
      if (error instanceof OfflineError) setOnline(false)
      else console.error(error)
    }
  }, [forget, say])

  const adopt = useCallback((session: Session) => {
    if (user.current === session.user.id) return
    user.current = session.user.id
    setUserId(session.user.id)
    void refresh()
  }, [refresh])

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (session) adopt(session)
      else if (event === 'SIGNED_OUT') forget()
      else if (localStorage.getItem(SESSION_KEY)) setOnline(false) // Session gardée, serveur injoignable.
      else forget()
    })
    return () => data.subscription.unsubscribe()
  }, [adopt, forget])

  // Se remettre à jour : changement venu d'un autre appareil, retour dans l'application, réseau retrouvé.
  useEffect(() => {
    const wake = async () => {
      if (document.visibilityState !== 'visible') return
      if (user.current) return refresh()
      const { data } = await supabase.auth.getSession()
      if (data.session) adopt(data.session)
    }
    const lost = () => setOnline(false)
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)
    window.addEventListener('offline', lost)
    const timer = setInterval(wake, 20_000)
    return () => {
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', wake)
      window.removeEventListener('offline', lost)
      clearInterval(timer)
    }
  }, [adopt, refresh])

  useEffect(() => {
    if (!userId) return
    let timer: ReturnType<typeof setTimeout>
    const soon = () => {
      clearTimeout(timer)
      timer = setTimeout(refresh, 150)
    }
    const channel = onRemoteChange(soon, (live) => live && soon())
    return () => {
      clearTimeout(timer)
      void supabase.removeChannel(channel)
    }
  }, [userId, refresh])

  const attempt = useCallback(async (action: () => Promise<unknown>) => {
    pending.current++
    generation.current++
    try {
      await action()
      return true
    } catch (error) {
      if (error instanceof OfflineError) {
        setOnline(false)
        say('Pas de réseau : rien n’a été enregistré')
      } else {
        console.error(error)
        say(error instanceof Error ? error.message : 'Rien n’a été enregistré, réessaie')
      }
      return false
    } finally {
      pending.current--
      void refresh()
    }
  }, [refresh, say])

  const actions = useMemo(() => {
    /** Affiche le changement tout de suite, puis l'enregistre. Sinon, remet l'affichage d'avant. */
    async function optimistic(change: (s: Snapshot) => Snapshot, save: () => Promise<unknown>) {
      if (!navigator.onLine) {
        setOnline(false)
        say('Pas de réseau : rien n’a été modifié')
        return false
      }
      let before: Snapshot | null | undefined
      setSnapshot((s) => {
        before = s
        return s && change(s)
      })
      const saved = await attempt(save)
      if (!saved) setSnapshot(before)
      return saved
    }

    const patchItems = (ids: string[], patch: ItemPatch) =>
      optimistic(
        (s) => ({
          ...s,
          items: s.items
            .map((i) => (ids.includes(i.id) ? { ...i, ...patch } : i))
            .filter((i) => !i.deleted_at),
        }),
        () => run(supabase.from('shopping_items').update(patch).in('id', ids)),
      )

    const patchTask = (id: string, patch: TaskPatch) =>
      optimistic(
        (s) => ({
          ...s,
          tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)).filter((t) => !t.deleted_at),
        }),
        () => run(supabase.from('tasks').update(patch).eq('id', id)),
      )

    const patchWork = (id: string, patch: WorkPatch) =>
      optimistic(
        (s) => ({
          ...s,
          workItems: s.workItems.map((i) => (i.id === id ? { ...i, ...patch } : i)).filter((i) => !i.deleted_at),
        }),
        () => run(supabase.from('work_items').update(patch).eq('id', id)),
      )

    /** Change de liste : la copie d'abord, puis l'original à la corbeille. Rien ne se perd si le réseau coupe entre les deux. */
    async function move(from: { table: string; id: string }, to: { table: string; fields: object }, text: string) {
      const id = crypto.randomUUID()
      const trash = (table: string, row: string, deleted_at: string | null) =>
        run(supabase.from(table).update({ deleted_at }).eq('id', row))
      const moved = await attempt(async () => {
        await run(supabase.from(to.table).insert({ id, ...to.fields }))
        try {
          await trash(from.table, from.id, new Date().toISOString())
        } catch (error) {
          await trash(to.table, id, new Date().toISOString()).catch(console.error)
          throw error
        }
      })
      if (!moved) return
      say({
        text,
        action: { label: 'Annuler', run: () => void attempt(async () => {
          await trash(from.table, from.id, null)
          await trash(to.table, id, new Date().toISOString())
        }) },
      })
    }

    return {
      patchItems,
      patchTask,
      patchWork,

      addWork(fields: WorkFields) {
        const id = crypto.randomUUID()
        return optimistic(
          (s) => ({ ...s, workItems: [...s.workItems, { ...fields, id, done_at: null, created_at: new Date().toISOString(), deleted_at: null }] }),
          () => run(supabase.from('work_items').insert({ id, ...fields })),
        )
      },

      async toggleWork(item: WorkItem) {
        const done_at = item.done_at ? null : new Date().toISOString()
        if (await patchWork(item.id, { done_at })) {
          say({ text: done_at ? 'Fait' : 'Remis à faire', action: { label: 'Annuler', run: () => void patchWork(item.id, { done_at: item.done_at }) } })
        }
      },

      addItems(added: NewItem[]) {
        const rows = added.map((item) => ({ id: crypto.randomUUID(), ...item }))
        const created_at = new Date().toISOString()
        return optimistic(
          (s) => ({ ...s, items: [...s.items, ...rows.map((r) => ({ ...r, done_at: null, deleted_at: null, created_at }))] }),
          () => run(supabase.from('shopping_items').insert(rows)),
        )
      },

      addEvent(fields: NewEvent) {
        const id = crypto.randomUUID()
        const blank = {
          assignee_id: null, also_ids: [], start_time: null, end_time: null, reminder: 'none' as const,
          repeat: 'none' as const, repeat_until: null, skip_holidays: false, skipped_on: [],
          created_at: new Date().toISOString(), deleted_at: null,
        }
        return optimistic(
          (s) => ({ ...s, events: [...s.events, { ...blank, ...fields, id }] }),
          () => run(supabase.from('events').insert({ id, ...fields })),
        )
      },

      patchEvent: (id: string, patch: EventPatch) =>
        optimistic(
          (s) => ({
            ...s,
            events: s.events.map((e) => (e.id === id ? { ...e, ...patch } : e)).filter((e) => !e.deleted_at),
          }),
          () => run(supabase.from('events').update(patch).eq('id', id)),
        ),

      addRecipe(fields: Pick<Recipe, 'name' | 'ingredients' | 'instructions'>) {
        const id = crypto.randomUUID()
        return optimistic(
          (s) => ({ ...s, recipes: [...s.recipes, { ...fields, id, created_at: new Date().toISOString(), deleted_at: null }] }),
          () => run(supabase.from('recipes').insert({ id, ...fields })),
        )
      },

      patchRecipe: (id: string, patch: RecipePatch) =>
        optimistic(
          (s) => ({
            ...s,
            recipes: s.recipes.map((r) => (r.id === id ? { ...r, ...patch } : r)).filter((r) => !r.deleted_at),
          }),
          () => run(supabase.from('recipes').update(patch).eq('id', id)),
        ),

      setMeal: (meal: Meal) =>
        optimistic(
          (s) => ({ ...s, meals: [...s.meals.filter((m) => m.day !== meal.day), meal] }),
          () => run(supabase.from('meals').upsert(meal, { onConflict: 'household_id,day' })),
        ),

      keepRecipes(drafts: Draft[]) {
        const rows = drafts.map(({ id, name, ingredients, instructions }) => ({ id, name, ingredients, instructions }))
        const planned = drafts.flatMap(({ id, day, name }) => (day ? [{ day, recipe_id: id, label: name }] : []))
        const created_at = new Date().toISOString()
        return optimistic(
          (s) => ({
            ...s,
            recipes: [...s.recipes, ...rows.map((r) => ({ ...r, created_at, deleted_at: null }))],
            meals: [...s.meals.filter((m) => !planned.some((p) => p.day === m.day)), ...planned],
          }),
          async () => {
            // Si la suite échoue, un nouvel essai ne crée pas les recettes deux fois.
            await run(supabase.from('recipes').upsert(rows, { onConflict: 'id', ignoreDuplicates: true }))
            if (planned.length) await run(supabase.from('meals').upsert(planned, { onConflict: 'household_id,day' }))
          },
        )
      },

      addHouse(fields: HouseFields) {
        const id = crypto.randomUUID()
        return optimistic(
          (s) => ({ ...s, homeItems: [...s.homeItems, { ...fields, id, created_at: new Date().toISOString(), deleted_at: null }] }),
          () => run(supabase.from('home_items').insert({ id, ...fields })),
        )
      },

      patchHouse: (id: string, patch: Partial<HouseFields> & { deleted_at?: string }) =>
        optimistic(
          (s) => ({
            ...s,
            homeItems: s.homeItems.map((i) => (i.id === id ? { ...i, ...patch } : i)).filter((i) => !i.deleted_at),
          }),
          () => run(supabase.from('home_items').update(patch).eq('id', id)),
        ),

      taskToHouse: (task: Task, fields: HouseFields) =>
        move({ table: 'tasks', id: task.id }, { table: 'home_items', fields }, 'Rangé dans Maison'),

      houseToTask: (item: HomeItem) =>
        move({ table: 'home_items', id: item.id }, { table: 'tasks', fields: asTask(item) }, 'Remis dans les tâches'),

      async completeHouse(item: HomeItem, note = '', ended = false) {
        // La base calcule la prochaine date et nous la rend.
        await attempt(async () => {
          const [done] = await run(supabase.rpc('complete_home_item', { item: item.id, note })) as { log_id: string; next_due_on: string | null }[]
          if (ended) await run(supabase.from('home_items').update({ progress: 'done' }).eq('id', item.id))
          say({
            text: done.next_due_on ? `Fait. Prochaine fois : ${dayLabel(done.next_due_on).toLowerCase()}` : 'Fait, gardé dans l’historique',
            action: { label: 'Annuler', run: () => void attempt(async () => {
              await run(supabase.rpc('undo_home_log', { log: done.log_id }))
              if (ended) await run(supabase.from('home_items').update({ progress: item.progress }).eq('id', item.id))
            }) },
          })
        })
      },

      async addPlace({ name, latitude, longitude }: City) {
        // Au kilomètre près : c'est la météo d'une commune, pas une adresse.
        const row = { id: crypto.randomUUID(), name, latitude: Number(latitude.toFixed(2)), longitude: Number(longitude.toFixed(2)) }
        const place: Place = { ...row, pinned_at: null, created_at: new Date().toISOString() }
        const saved = await optimistic(
          (s) => ({ ...s, places: [...s.places, place] }),
          () => run(supabase.from('weather_places').insert(row)),
        )
        return saved ? row.id : null
      },

      pinPlace(id: string) {
        const pinned_at = new Date().toISOString()
        return optimistic(
          (s) => ({ ...s, places: s.places.map((p) => (p.id === id ? { ...p, pinned_at } : p)) }),
          () => run(supabase.from('weather_places').update({ pinned_at }).eq('id', id)),
        )
      },

      dropPlace: (id: string) =>
        optimistic(
          (s) => ({ ...s, places: s.places.filter((p) => p.id !== id) }),
          () => run(supabase.from('weather_places').delete().eq('id', id)),
        ),

      async addTask(fields: TaskPatch & { title: string }) {
        const id = crypto.randomUUID()
        const blank: Task = {
          id, title: '', notes: '', assignee_id: null, also_ids: [], priority: 'normal', due_on: null, due_time: null,
          repeat: 'none', done_at: null, last_done_at: null, deleted_at: null, created_at: new Date().toISOString(),
        }
        const saved = await optimistic(
          (s) => ({ ...s, tasks: [...s.tasks, { ...blank, ...fields }] }),
          () => run(supabase.from('tasks').insert({ id, ...fields })),
        )
        return saved ? id : null
      },

      async toggleTask(task: Task) {
        if (task.repeat === 'none') {
          const done_at = task.done_at ? null : new Date().toISOString()
          if ((await patchTask(task.id, { done_at })) && done_at) {
            say({ text: 'Tâche faite', action: { label: 'Annuler', run: () => void patchTask(task.id, { done_at: null }) } })
          }
          return
        }
        // Répétée : la base calcule la prochaine date et nous la rend.
        await attempt(async () => {
          const rows = await run(
            supabase.from('tasks').update({ done_at: new Date().toISOString() }).eq('id', task.id).select('due_on'),
          )
          const next = rows?.[0]?.due_on as string | undefined
          say({
            text: next ? `Fait. Prochaine fois : ${dayLabel(next).toLowerCase()}` : 'Fait',
            action: { label: 'Annuler', run: () => void patchTask(task.id, { last_done_at: null }) },
          })
        })
      },
    }
  }, [attempt, say])

  const signOut = useCallback(async () => {
    await supabase.auth.signOut({ scope: 'local' })
    forget()
  }, [forget])

  const store = useMemo<Store>(
    () => ({ snapshot, online, syncedAt, loaded, toast, say, refresh, attempt, signOut, ...actions }),
    [snapshot, online, syncedAt, loaded, toast, say, refresh, attempt, signOut, actions],
  )
  return <Context value={store}>{children}</Context>
}
