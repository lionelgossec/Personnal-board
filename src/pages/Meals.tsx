import { useState } from 'react'
import { addDays, dayMonth, longDay, today, weekday, weekOf } from '../lib/calendar'
import { mealName } from '../lib/meals'
import { needsNothing, type Draft } from '../lib/recipes'
import { useHome } from '../lib/store'
import type { Recipe } from '../lib/types'
import { Icon } from '../ui/Icon'
import { byName, MealSheet, NeedsSheet, RecipeSheet } from '../ui/Meals'
import { AskSheet, DraftsSheet, InnerSheet } from '../ui/Recipes'

/** Le panneau ouvert, et les soirs dont il parle. */
type Step =
  | { name: 'meal'; day: string }
  | { name: 'recipe'; recipe: Recipe }
  | { name: 'ask' | 'inner' | 'shop'; days: string[] }
  | { name: 'drafts'; days: string[]; drafts: Draft[] }

export function Meals() {
  const { loaded, online } = useHome()
  const [tab, setTab] = useState<'Semaine' | 'Recettes'>('Semaine')
  if (!loaded) return <p className="empty">{online ? 'Chargement…' : 'Les repas reviendront avec le réseau.'}</p>
  return (
    <>
      <div className="chips" role="group" aria-label="Affichage">
        {(['Semaine', 'Recettes'] as const).map((t) => <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>)}
      </div>
      {tab === 'Semaine' ? <MealWeek /> : <RecipeBook />}
    </>
  )
}

export function MealWeek({ compact }: { compact?: boolean }) {
  const { meals, recipes, me, online, say } = useHome()
  const now = today()
  const [start, setStart] = useState(now)
  const [step, setStep] = useState<Step | null>(null)
  const close = () => setStep(null)
  const week = weekOf(compact ? now : start)
  const canEdit = online && me.role !== 'kiosk'
  // Les soirs déjà passés ne comptent plus dans les courses.
  const ahead = week.filter((d) => d >= now)
  const plannedOn = (days: string[]) =>
    meals.filter((m) => days.includes(m.day) && recipes.some((r) => r.id === m.recipe_id && r.ingredients.trim()))
  const eveningsOn = (days: string[]) => days.flatMap((day) => {
    const meal = meals.find((m) => m.day === day)
    const recipe = recipes.find((r) => r.id === meal?.recipe_id)
    const name = mealName(meal, recipes)
    return name ? [{ day, name, ingredients: recipe?.ingredients, missing: !recipe && !needsNothing(name) }] : []
  })
  const stateOf = (day: string) => {
    const [evening] = eveningsOn([day])
    if (!evening) return ''
    if (evening.missing) return 'Recette à créer'
    return evening.ingredients === undefined ? 'Rien à acheter' : evening.ingredients.trim() ? 'Recette prête' : 'Recette sans ingrédient'
  }

  function prepare() {
    if (canEdit && eveningsOn(ahead).some((e) => e.missing)) setStep({ name: 'ask', days: ahead })
    else if (plannedOn(ahead).length) setStep({ name: 'shop', days: ahead })
    else say(eveningsOn(ahead).length ? 'Aucun ingrédient à acheter pour ces repas' : 'Note d’abord un repas pour un soir à venir')
  }

  return (
    <>
      {!compact && (
        <div className="period">
          <button className="icon" aria-label="Semaine précédente" onClick={() => setStart(addDays(start, -7))}><Icon name="back" /></button>
          <b aria-live="polite">{dayMonth(week[0])} au {dayMonth(week[6])}</b>
          <button className="icon" aria-label="Semaine suivante" onClick={() => setStart(addDays(start, 7))}><Icon name="forward" /></button>
        </div>
      )}
      <ul className="card rows meals">
        {week.map((d) => {
          const dish = mealName(meals.find((m) => m.day === d), recipes)
          return (
            <li key={d}>
              <button className="row" disabled={!canEdit} aria-label={`${longDay(d)} : ${dish || 'à choisir'}`} onClick={() => setStep({ name: 'meal', day: d })}>
                <span className={d === now ? 'weekday now' : 'weekday'}>{weekday(d)}</span>
                <span className={dish ? 'label' : 'label none'}>{dish || (canEdit ? 'À choisir' : '')}
                  {!compact && dish && <span className="due">{stateOf(d)}</span>}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {!compact && ahead.length > 0 && (
        <button className="primary big" disabled={!online} onClick={prepare}>Préparer les courses</button>
      )}
      {step?.name === 'meal' && (
        <MealSheet day={step.day} onClose={close}
          onRecipe={(recipe) => setStep({ name: 'recipe', recipe })} onAsk={() => setStep({ name: 'ask', days: [step.day] })} />
      )}
      {step?.name === 'recipe' && <RecipeSheet recipe={step.recipe} onClose={close} />}
      {step?.name === 'ask' && (
        <AskSheet evenings={eveningsOn(step.days)} onClose={close}
          onInner={() => setStep({ name: 'inner', days: step.days })}
          onDrafts={(drafts) => setStep({ name: 'drafts', days: step.days, drafts })}
          onShop={plannedOn(step.days).length ? () => setStep({ name: 'shop', days: step.days }) : undefined} />
      )}
      {step?.name === 'inner' && (
        <InnerSheet evenings={eveningsOn(step.days)} onClose={close}
          onDrafts={(drafts) => setStep({ name: 'drafts', days: step.days, drafts })} />
      )}
      {step?.name === 'drafts' && (
        <DraftsSheet drafts={step.drafts} onClose={close} onKept={() => setStep({ name: 'shop', days: step.days })} />
      )}
      {step?.name === 'shop' && (
        <NeedsSheet meals={plannedOn(step.days)} onClose={close}
          period={step.days.length > 1 ? `De ${weekday(step.days[0]).toLowerCase()} à dimanche` : longDay(step.days[0])} />
      )}
    </>
  )
}

function RecipeBook() {
  const { recipes, me, online } = useHome()
  const [editing, setEditing] = useState<Recipe | 'new' | null>(null)
  const canEdit = online && me.role !== 'kiosk'
  return (
    <>
      {recipes.length ? (
        <ul className="card rows">
          {[...recipes].sort(byName).map((r) => {
            const count = r.ingredients.split('\n').filter((l) => l.trim()).length
            return (
              <li key={r.id}>
                <button className="row" disabled={!canEdit} onClick={() => setEditing(r)}>
                  <span className="label">{r.name}<span className="due">{count ? `${count} ${count > 1 ? 'ingrédients' : 'ingrédient'}` : 'Sans ingrédient'}</span></span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : <p className="empty">Aucune recette pour l’instant.</p>}
      {canEdit && <button className="primary big" onClick={() => setEditing('new')}>Ajouter une recette</button>}
      {editing && <RecipeSheet recipe={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}
