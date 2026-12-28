import type { Meal, Recipe, ShoppingItem } from './types'

export type Need = { key: string; label: string; quantity: string; from: string[]; listed: ShoppingItem | undefined }

const units: Record<string, [string, number]> = {
  kg: ['g', 1000], g: ['g', 1], l: ['cl', 100], dl: ['cl', 10], cl: ['cl', 1], ml: ['cl', 0.1],
}

/** Sans accent, majuscule ni pluriel : « Œufs » et « œuf » sont le même article. */
export const itemKey = (label: string) =>
  label.toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[\s'’]+/).map((w) => (w.length > 3 ? w.replace(/[sx]$/, '') : w)).join(' ').trim()

/** « 1,5 kg de pommes » : quantité, unité de base, nom. Sans nombre au début, tout est le nom. */
export function parseIngredient(line: string) {
  const text = line.trim().replace(/^[-•*]\s*/, '')
  const match = text.match(/^(\d+)\/(\d+)\s+(.+)$/) ? null : text.match(/^(\d+(?:[.,]\d+)?)\s*(.+)$/)
  const fraction = text.match(/^(\d+)\/([1-9]\d*)\s+(.+)$/)
  if (!match && !fraction) return { amount: null, unit: '', label: text }
  let amount = fraction ? Number(fraction[1]) / Number(fraction[2]) : Number(match![1].replace(',', '.'))
  let rest = fraction ? fraction[3] : match![2]
  let unit = ''
  const measured = rest.match(/^(kg|g|cl|dl|ml|l)\s+(.+)$/i)
  if (measured) {
    const [base, factor] = units[measured[1].toLowerCase()]
    unit = base
    amount *= factor
    rest = measured[2].replace(/^(?:de |d['’])/i, '')
  }
  return { amount, unit, label: rest }
}

function showAmount(amount: number | null, unit: string) {
  if (amount === null) return ''
  const [value, name] = unit === 'g' && amount >= 1000 ? [amount / 1000, 'kg'] : unit === 'cl' && amount >= 100 ? [amount / 100, 'l'] : [amount, unit]
  return `${value.toLocaleString('fr-FR', { maximumFractionDigits: 2 })}${name && ` ${name}`}`
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Les ingrédients des repas donnés : même article et même unité, on additionne. */
export function shoppingNeeds(meals: Meal[], recipes: Recipe[], items: ShoppingItem[]): Need[] {
  const sums = new Map<string, { label: string; amount: number | null; unit: string; from: string[] }>()
  for (const meal of meals) {
    const recipe = recipes.find((r) => r.id === meal.recipe_id)
    if (!recipe) continue
    for (const line of recipe.ingredients.split('\n').filter((l) => l.trim())) {
      const { amount, unit, label } = parseIngredient(line)
      const key = `${itemKey(label)}|${amount === null ? 'x' : unit}`
      const sum = sums.get(key)
      if (!sum) sums.set(key, { label: capital(label), amount, unit, from: [recipe.name] })
      else {
        if (sum.amount !== null) sum.amount += amount!
        if (!sum.from.includes(recipe.name)) sum.from.push(recipe.name)
      }
    }
  }
  return [...sums].map(([key, { label, amount, unit, from }]) => ({
    key, from,
    label: label.slice(0, 120),
    quantity: showAmount(amount, unit).slice(0, 40),
    listed: items.find((i) => !i.done_at && itemKey(i.label) === itemKey(label)),
  }))
}

/** Le nom actuel de la recette, sinon le texte gardé avec le repas. */
export function mealName(meal: Meal | undefined, recipes: Recipe[]) {
  return recipes.find((r) => r.id === meal?.recipe_id)?.name ?? meal?.label ?? ''
}

/** Les soirs passés où la recette était au menu, du plus récent au plus ancien. */
export const cookedOn = (recipeId: string, meals: Meal[], now: string) =>
  meals.filter((m) => m.recipe_id === recipeId && m.day < now).map((m) => m.day).sort().reverse()
