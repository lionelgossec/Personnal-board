import { useState } from 'react'
import { longDay } from '../lib/calendar'
import { shoppingNeeds } from '../lib/meals'
import { useHome } from '../lib/store'
import type { Draft } from '../lib/recipes'
import type { Meal, Recipe } from '../lib/types'
import { Icon } from './Icon'
import { Sheet } from './Sheet'

export const byName = (a: Recipe, b: Recipe) => a.name.localeCompare(b.name, 'fr')

export function MealSheet({ day, onAsk, onClose }: { day: string; onAsk: () => void; onClose: () => void }) {
  const { meals, recipes, setMeal } = useHome()
  const meal = meals.find((m) => m.day === day)
  const recipe = recipes.find((r) => r.id === meal?.recipe_id)
  const [text, setText] = useState(recipe ? '' : meal?.label ?? '')
  const choose = (recipe_id: string | null, label: string) => {
    void setMeal({ day, recipe_id, label })
    onClose()
  }
  return (
    <Sheet title={`${longDay(day)}, le soir`} onClose={onClose}>
      {recipe && <button className="primary big" onClick={() => { location.hash = `#/recette/${recipe.id}` }}>Voir la recette</button>}
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) choose(null, text.trim()) }}>
        <label>Écrire un repas
          <span className="add">
            <input value={text} maxLength={120} placeholder="Restes, restaurant…" autoComplete="off" enterKeyHint="done" onChange={(e) => setText(e.target.value)} />
            <button className="primary">OK</button>
          </span>
        </label>
      </form>
      {!recipe && meal?.label && <button className="soft" onClick={onAsk}>Créer la recette de ce repas</button>}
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
      ) : null}
      {meal?.label && <button className="danger" onClick={() => choose(null, '')}>Vider ce soir-là</button>}
      <button className="quiet" onClick={onClose}>Annuler</button>
    </Sheet>
  )
}

/** `draft` : une recette proposée, corrigée avant d'être enregistrée. */
export function RecipeSheet({ recipe, draft, onDraft, onClose }: {
  recipe: Recipe | null; draft?: Draft; onDraft?: (fields: Pick<Draft, 'name' | 'ingredients' | 'instructions'>) => void; onClose: () => void
}) {
  const { addRecipe, patchRecipe, say } = useHome()
  const [form, setForm] = useState({
    name: (recipe ?? draft)?.name ?? '',
    ingredients: (recipe ?? draft)?.ingredients ?? '',
    instructions: (recipe ?? draft)?.instructions ?? '',
  })
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }))
  const link = form.instructions.match(/https?:\/\/\S+/)?.[0]

  function save() {
    const next = { ...form, name: form.name.trim() }
    if (onDraft) onDraft(next)
    else if (!recipe) void addRecipe(next).then((saved) => saved && say('Recette enregistrée'))
    else {
      const patch = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== recipe[k as keyof typeof next]))
      if (Object.keys(patch).length) void patchRecipe(recipe.id, patch)
    }
    onClose()
  }

  return (
    <Sheet title={draft ? 'Corriger la recette' : recipe ? 'Modifier la recette' : 'Nouvelle recette'} onClose={onClose}>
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
  const [kept, setKept] = useState(() => new Set<string>())
  // Rien n'est coché d'avance : une recette contient surtout des choses déjà au placard.
  const missing = needs.filter((n) => !n.listed).map((n) => n.key)
  const count = `${kept.size} ${kept.size > 1 ? 'articles' : 'article'}`

  function toggle(key: string) {
    const next = new Set(kept)
    if (!next.delete(key)) next.add(key)
    setKept(next)
  }

  return (
    <Sheet title="Qu’est-ce qu’il te manque ?" onClose={onClose}>
      <p className="hint">{period}. {needs.length ? 'Coche ce que tu n’as pas : seul ce qui est coché ira dans les courses.' : 'Aucun ingrédient à acheter.'}</p>
      {missing.length > 1 && (
        <button className="quiet left" onClick={() => setKept(new Set(kept.size ? [] : missing))}>{kept.size ? 'Tout décocher' : 'Tout cocher'}</button>
      )}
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
      }}>{kept.size ? `Ajouter ${count} aux courses` : 'Rien de coché'}</button>
      <button className="quiet" onClick={onClose}>Annuler</button>
    </Sheet>
  )
}
