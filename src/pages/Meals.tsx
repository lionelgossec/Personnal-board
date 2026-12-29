import { useState } from 'react'
import { addDays, dayMonth, fullDay, longDay, today, weekday, weekOf } from '../lib/calendar'
import { cookedOn, mealName } from '../lib/meals'
import { needsNothing, type Draft } from '../lib/recipes'
import { replaceHash } from '../lib/nav'
import { useKept } from '../lib/kept'
import { useHome } from '../lib/store'
import { Dock } from '../ui/Dock'
import { Icon } from '../ui/Icon'
import { byName, MealSheet, NeedsSheet, RecipeSheet } from '../ui/Meals'
import { AskSheet, DraftsSheet, InnerSheet } from '../ui/Recipes'

/** Le panneau ouvert, et les soirs dont il parle. */
type Step =
  | { name: 'meal'; day: string }
  | { name: 'ask' | 'inner' | 'shop'; days: string[] }
  | { name: 'drafts'; days: string[]; drafts: Draft[] }

const tabs = { Semaine: '#/repas', Recettes: '#/recettes', Historique: '#/historique' }

export function Meals({ tab }: { tab: keyof typeof tabs }) {
  const { loaded, online } = useHome()
  if (!loaded) return <p className="empty">{online ? 'Chargement…' : 'Les repas reviendront avec le réseau.'}</p>
  return (
    <>
      <div className="chips views" role="group" aria-label="Affichage">
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map((t) => <button key={t} aria-pressed={tab === t} onClick={() => replaceHash(tabs[t])}>{t}</button>)}
      </div>
      {tab === 'Semaine' ? <MealWeek /> : tab === 'Recettes' ? <RecipeBook /> : <History />}
    </>
  )
}

export function MealWeek({ compact }: { compact?: boolean }) {
  const { meals, recipes, me, online, say } = useHome()
  const now = today()
  const [start, setStart] = useKept('week', now)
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
    else say('Aucun ingrédient à acheter pour ces repas')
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
          const meal = meals.find((m) => m.day === d)
          const dish = mealName(meal, recipes)
          // L'accueil et l'iPad partagé ouvrent la recette pour cuisiner ; l'onglet Repas change le menu.
          const recipe = compact || !canEdit ? recipes.find((r) => r.id === meal?.recipe_id) : undefined
          return (
            <li key={d} className={d === now ? 'now' : undefined}>
              <button className="row" disabled={!canEdit && !recipe}
                onClick={() => { if (recipe) location.hash = `#/recette/${recipe.id}`; else setStep({ name: 'meal', day: d }) }}>
                <span className="weekday">{weekday(d)}</span>
                <span className={dish ? 'label' : 'label none'}>{dish || (canEdit ? 'À choisir' : 'Pas encore choisi')}
                  {!compact && dish && <span className="due">{stateOf(d)}</span>}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {!compact && ahead.length > 0 && (
        <>
          <Dock><button className="primary big" disabled={!online || !eveningsOn(ahead).length} onClick={prepare}>Préparer les courses</button></Dock>
          {!eveningsOn(ahead).length && <p className="hint">Note d’abord un repas pour un soir à venir.</p>}
        </>
      )}
      {step?.name === 'meal' && (
        <MealSheet day={step.day} onClose={close} onAsk={() => setStep({ name: 'ask', days: [step.day] })} />
      )}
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

/** Les repas des soirs passés. Un repas noté compte comme fait dès le lendemain. */
function History() {
  const { meals, recipes } = useHome()
  const now = today()
  const past = meals.filter((m) => m.day < now && m.label && !needsNothing(m.label)).sort((a, b) => b.day.localeCompare(a.day))
  return (
    <>
      <p className="hint">Un repas noté compte comme fait dès le lendemain. S’il n’a pas été fait, change-le dans Semaine.</p>
      {past.length ? (
        <ul className="card rows">
          {past.map((m) => {
            const recipe = recipes.find((r) => r.id === m.recipe_id)
            return (
              <li key={m.day}>
                <button className="row" disabled={!recipe} onClick={() => { location.hash = `#/recette/${m.recipe_id}` }}>
                  <span className="label">{mealName(m, recipes)}<span className="due">{fullDay(m.day)}</span></span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : <p className="empty">Rien pour l’instant : les repas arrivent ici le lendemain.</p>}
    </>
  )
}

function RecipeBook() {
  const { recipes, meals, me, online } = useHome()
  const [adding, setAdding] = useState(false)
  const canEdit = online && me.role !== 'kiosk'
  return (
    <>
      {recipes.length ? (
        <ul className="card rows">
          {[...recipes].sort(byName).map((r) => {
            const [last] = cookedOn(r.id, meals, today())
            const count = r.ingredients.split('\n').filter((l) => l.trim()).length
            return (
              <li key={r.id}>
                <button className="row" onClick={() => { location.hash = `#/recette/${r.id}` }}>
                  <span className="label">{r.name}<span className="due">{count ? `${count} ${count > 1 ? 'ingrédients' : 'ingrédient'}` : 'Sans ingrédient'}{last && ` · faite le ${fullDay(last).toLowerCase()}`}</span></span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : <p className="empty">Aucune recette pour l’instant.</p>}
      {canEdit && <Dock><button className="primary big" onClick={() => setAdding(true)}>Ajouter une recette</button></Dock>}
      {adding && <RecipeSheet recipe={null} onClose={() => setAdding(false)} />}
    </>
  )
}
