import { useEffect, useState } from 'react'
import { fullDay, longDay, today } from '../lib/calendar'
import { cookedOn } from '../lib/meals'
import { cookingSteps } from '../lib/recipes'
import { useHome } from '../lib/store'
import type { Meal } from '../lib/types'
import { Icon } from '../ui/Icon'
import { RecipeSheet } from '../ui/Meals'

/** « Ce soir », ou le prochain soir où la recette est prévue. */
export function cookingOver(id: string, meals: Meal[]) {
  const now = today()
  const next = meals.filter((m) => m.recipe_id === id && m.day >= now).map((m) => m.day).sort()[0]
  return next === now ? 'Ce soir' : next ? longDay(next) : 'Recette'
}

/** Garde l'écran allumé tant que la page est ouverte. Le navigateur l'annule quand on change d'application. */
function useAwake() {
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

// Ce qui est coché reste si l'on passe par une autre page, jusqu'au lendemain.
const progress = new Map<string, Set<string>>()

export function Cooking({ id }: { id: string }) {
  const { recipes, meals, loaded, online, me, setMeal, say } = useHome()
  const awake = useAwake()
  const [editing, setEditing] = useState(false)
  const key = `${id} ${today()}`
  const [done, setDone] = useState(() => progress.get(key) ?? new Set<string>())
  const recipe = recipes.find((r) => r.id === id)
  if (!recipe) {
    return <p className="empty">{loaded ? 'Cette recette n’est plus là.' : online ? 'Chargement…' : 'La recette reviendra avec le réseau.'}</p>
  }
  const ingredients = recipe.ingredients.split('\n').map((l) => l.trim()).filter(Boolean)
  const steps = cookingSteps(recipe.instructions)

  const canEdit = online && me.role !== 'kiosk'
  const tonight = meals.find((m) => m.day === today())
  const cooked = cookedOn(id, meals, today())

  async function cookTonight() {
    const before = tonight ?? { day: today(), recipe_id: null, label: '' }
    if (await setMeal({ day: today(), recipe_id: id, label: recipe!.name })) {
      say({ text: 'Notée pour ce soir', action: { label: 'Annuler', run: () => void setMeal(before) } })
    }
  }

  function toggle(line: string) {
    const next = new Set(done)
    if (!next.delete(line)) next.add(line)
    progress.set(key, next)
    setDone(next)
  }

  return (
    <>
      <div className="cooking">
        {ingredients.length > 0 && (
          <section className="card">
            <h2>Ingrédients</h2>
            <ul className="rows">
              {ingredients.map((text, i) => {
                const line = `i${i} ${text}`
                return (
                  <li key={line}>
                    <button className="row" aria-pressed={done.has(line)} onClick={() => toggle(line)}>
                      <span className="box">{done.has(line) && <Icon name="check" size={16} />}</span>
                      <span className="label">{text}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
        <section className="card">
          <h2>Préparation</h2>
          {steps.length ? (
            <ol className="rows">
              {steps.map((text, i) => {
                const line = `s${i} ${text}`
                const link = text.match(/https?:\/\/\S+/)?.[0]
                return (
                  <li key={line}>
                    {link ? <a className="link" href={link} target="_blank" rel="noreferrer">{text === link ? 'Ouvrir la recette en ligne' : text}</a> : (
                      <button className="row" aria-pressed={done.has(line)} onClick={() => toggle(line)}>
                        <span className="number">{done.has(line) ? <Icon name="check" size={18} /> : i + 1}</span>
                        <span className="label">{text}</span>
                      </button>
                    )}
                  </li>
                )
              })}
            </ol>
          ) : <p className="empty">Aucune étape écrite.</p>}
        </section>
      </div>
      {awake && <p className="hint">L’écran reste allumé tant que cette page est ouverte.</p>}
      {canEdit && tonight?.recipe_id !== id && <button className="soft" onClick={cookTonight}>Je la fais ce soir</button>}
      <section className="card">
        <h2>Déjà faite</h2>
        {cooked.length
          ? <ul className="plain">{cooked.map((d) => <li key={d}>{fullDay(d)}</li>)}</ul>
          : <p className="empty">Pas encore. Elle comptera dès le lendemain du soir prévu.</p>}
      </section>
      {canEdit && <button className="quiet left" onClick={() => setEditing(true)}>Modifier la recette</button>}
      {editing && <RecipeSheet recipe={recipe} onClose={() => setEditing(false)} />}
    </>
  )
}
