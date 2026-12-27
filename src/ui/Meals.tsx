import { useState } from 'react'
import { longDay } from '../lib/calendar'
import { shoppingNeeds } from '../lib/meals'
import { useHome } from '../lib/store'
import type { Meal, Recipe } from '../lib/types'
import { Icon } from './Icon'
import { Sheet } from './Sheet'

export const byName = (a: Recipe, b: Recipe) => a.name.localeCompare(b.name, 'fr')

export function MealSheet({ day, onClose }: { day: string; onClose: () => void }) {
  const { meals, recipes, setMeal } = useHome()
  const meal = meals.find((m) => m.day === day)
  const [text, setText] = useState(meal && !meal.recipe_id ? meal.label : '')
  const choose = (recipe_id: string | null, label: string) => {
    void setMeal({ day, recipe_id, label })
    onClose()
  }
  return (
    <Sheet title={`${longDay(day)}, le soir`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) choose(null, text.trim()) }}>
        <label>Écrire un repas
          <span className="add">
            <input value={text} maxLength={120} placeholder="Restes, restaurant…" autoComplete="off" enterKeyHint="done" onChange={(e) => setText(e.target.value)} />
            <button className="primary">OK</button>
          </span>
        </label>
      </form>
      {recipes.length > 0 ? (
        <>
          <p><b>Ou choisir une recette</b></p>
          <ul className="card rows">
            {[...recipes].sort(byName).map((r) => (
              <li key={r.id}>
                <button className="row" onClick={() => choose(r.id, r.name)}>
                  <span className="label">{r.name}</span>
                  {meal?.recipe_id === r.id && <Icon name="check" size={18} />}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : <p className="hint">Ajoute des recettes dans l’onglet Recettes : leurs ingrédients iront dans les courses.</p>}
      {meal?.label && <button className="danger" onClick={() => choose(null, '')}>Vider ce soir-là</button>}
      <button className="quiet" onClick={onClose}>Annuler</button>
    </Sheet>
  )
}

export function RecipeSheet({ recipe, onClose }: { recipe: Recipe | null; onClose: () => void }) {
  const { addRecipe, patchRecipe, say } = useHome()
  const [form, setForm] = useState({
    name: recipe?.name ?? '', ingredients: recipe?.ingredients ?? '', instructions: recipe?.instructions ?? '',
  })
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }))
  const link = form.instructions.match(/https?:\/\/\S+/)?.[0]

  function save() {
    const next = { ...form, name: form.name.trim() }
    if (!recipe) void addRecipe(next).then((saved) => saved && say('Recette enregistrée'))
    else {
      const patch = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== recipe[k as keyof typeof next]))
      if (Object.keys(patch).length) void patchRecipe(recipe.id, patch)
    }
    onClose()
  }

  return (
    <Sheet title={recipe ? 'Modifier la recette' : 'Nouvelle recette'} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save() }}>
        <label>Nom<input value={form.name} maxLength={120} required pattern=".*\S.*" placeholder="Par exemple Quiche lorraine" autoComplete="off" onChange={(e) => set({ name: e.target.value })} /></label>
        <label>Ingrédients, un par ligne<textarea rows={6} maxLength={4000} value={form.ingredients} placeholder={'400 g pâtes\n2 œufs'} onChange={(e) => set({ ingredients: e.target.value })} /></label>
        <label>Préparation ou lien (facultatif)<textarea rows={3} maxLength={8000} value={form.instructions} onChange={(e) => set({ instructions: e.target.value })} /></label>
        {link && <a className="link" href={link} target="_blank" rel="noreferrer">Ouvrir le lien</a>}
        <button className="primary big">Enregistrer</button>
        {recipe && (
          <button type="button" className="danger" onClick={async () => {
            onClose()
            if (await patchRecipe(recipe.id, { deleted_at: new Date().toISOString() })) say('Recette mise à la corbeille')
          }}>Supprimer</button>
        )}
        <button type="button" className="quiet" onClick={onClose}>Annuler</button>
      </form>
    </Sheet>
  )
}

export function NeedsSheet({ meals, period, onClose }: { meals: Meal[]; period: string; onClose: () => void }) {
  const { recipes, items, addItems, say } = useHome()
  const [needs] = useState(() => shoppingNeeds(meals, recipes, items))
  const [kept, setKept] = useState(() => new Set(needs.filter((n) => !n.listed).map((n) => n.key)))
  const count = `${kept.size} ${kept.size > 1 ? 'articles' : 'article'}`

  function toggle(key: string) {
    const next = new Set(kept)
    if (!next.delete(key)) next.add(key)
    setKept(next)
  }

  return (
    <Sheet title="Courses de la semaine" onClose={onClose}>
      <p className="hint">{period}. Décoche ce que tu as déjà.</p>
      <ul className="card rows">
        {needs.map((n) => (
          <li key={n.key}>
            <button className="row plainrow" aria-pressed={kept.has(n.key)} onClick={() => toggle(n.key)}>
              <span className="box">{kept.has(n.key) && <Icon name="check" size={16} />}</span>
              <span className="label">{n.label}
                <span className="due">{n.listed ? `Déjà dans la liste${n.listed.quantity && ` (${n.listed.quantity})`}` : n.from.join(', ')}</span>
              </span>
              <span className="meta">{n.quantity}</span>
            </button>
          </li>
        ))}
      </ul>
      <button className="primary big" disabled={!kept.size} onClick={async () => {
        onClose()
        const added = needs.filter((n) => kept.has(n.key)).map(({ label, quantity }) => ({ label, quantity }))
        if (await addItems(added)) {
          say({ text: `${count} ${kept.size > 1 ? 'ajoutés' : 'ajouté'} aux courses`, action: { label: 'Voir', run: () => { location.hash = '#/courses' } } })
        }
      }}>Ajouter {count} aux courses</button>
      <button className="quiet" onClick={onClose}>Annuler</button>
    </Sheet>
  )
}
