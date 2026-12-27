import { useState } from 'react'
import { addDays, dayMonth, longDay, today, weekday, weekOf } from '../lib/calendar'
import { mealName } from '../lib/meals'
import { useHome } from '../lib/store'
import type { Recipe } from '../lib/types'
import { Icon } from '../ui/Icon'
import { byName, MealSheet, NeedsSheet, RecipeSheet } from '../ui/Meals'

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
  const [choosing, setChoosing] = useState<string | null>(null)
  const [shopping, setShopping] = useState(false)
  const week = weekOf(compact ? now : start)
  const canEdit = online && me.role !== 'kiosk'
  // Les soirs déjà passés ne comptent plus dans les courses.
  const ahead = week.filter((d) => d >= now)
  const planned = meals.filter((m) => ahead.includes(m.day) && recipes.some((r) => r.id === m.recipe_id && r.ingredients.trim()))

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
              <button className="row" disabled={!canEdit} aria-label={`${longDay(d)} : ${dish || 'à choisir'}`} onClick={() => setChoosing(d)}>
                <span className={d === now ? 'weekday now' : 'weekday'}>{weekday(d)}</span>
                <span className={dish ? 'label' : 'label none'}>{dish || (canEdit ? 'À choisir' : '')}</span>
              </button>
            </li>
          )
        })}
      </ul>
      {!compact && ahead.length > 0 && (
        <button className="primary big" disabled={!online} onClick={() => (planned.length
          ? setShopping(true)
          : say('Choisis d’abord une recette avec des ingrédients pour un soir à venir'))}>Préparer les courses</button>
      )}
      {choosing && <MealSheet day={choosing} onClose={() => setChoosing(null)} />}
      {shopping && (
        <NeedsSheet meals={planned} onClose={() => setShopping(false)}
          period={ahead.length > 1 ? `De ${weekday(ahead[0]).toLowerCase()} à dimanche` : 'Pour dimanche soir'} />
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
