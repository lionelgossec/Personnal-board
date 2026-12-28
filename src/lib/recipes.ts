import { longDay } from './calendar'
import { itemKey } from './meals'

/** Une recette proposée, pas encore enregistrée. `day` : le soir prévu. */
export type Draft = { id: string; day: string | null; name: string; ingredients: string; instructions: string }
export type Planned = { day: string; name: string; ingredients?: string }

/** Les IA que l'on peut ouvrir. Seul Claude renvoie de lui-même, par son connecteur. */
export const ASSISTANTS = {
  Claude: 'https://claude.ai/new',
  ChatGPT: 'https://chatgpt.com/',
  Gemini: 'https://gemini.google.com/app',
  Autre: '',
} as const
export type Assistant = keyof typeof ASSISTANTS

export const AI_KEY = 'mon-assistant-ia'
export function savedAssistant(): Assistant {
  const saved = localStorage.getItem(AI_KEY)
  return saved && saved in ASSISTANTS ? (saved as Assistant) : 'Claude'
}
export function saveAssistant(ai: Assistant) {
  try {
    localStorage.setItem(AI_KEY, ai)
  } catch {
    // Stockage refusé : le choix vaut pour cette fois.
  }
}

/** Un repas qui ne demande ni recette ni courses. */
export const needsNothing = (label: string) =>
  /\b(resto|restaurant|restes?|livraison|a emporter|invites? chez)\b/.test(itemKey(label))

const shortDate = (day: string) => `${day.slice(8)}/${day.slice(5, 7)}`

/** Le texte à coller dans l'IA choisie. */
export function askText(meals: Planned[], people: number, ai: Assistant) {
  const lines = meals.map(({ day, name, ingredients }) => {
    const known = ingredients?.trim() ? ` (j’ai déjà la recette : ${ingredients.trim().split(/\s*\n\s*/).join(', ')})`
      : needsNothing(name) ? ' (rien à acheter)' : ''
    return `- ${longDay(day)} ${day.slice(0, 4)} : ${name}${known}`
  })
  return `Voici ${meals.length > 1 ? 'nos repas du soir prévus' : 'un repas du soir prévu'}, pour ${people} personnes :
${lines.join('\n')}

Propose une recette simple pour chaque repas qui n’en a pas. Un ingrédient par ligne : une quantité en g, kg, cl ou l, ou un nombre, puis le nom. Sans quantité pour le sel et les épices.
${ai === 'Claude'
    ? 'Quand je te dis OK, ajoute dans Mon Assistant, avec le connecteur, chaque recette à sa date. N’ajoute aucun article aux courses : je choisirai dans l’application ce qui me manque.'
    : `Réponds seulement sous cette forme, pour chaque recette :

REPAS jj/mm : nom du plat
INGRÉDIENTS :
un par ligne
PRÉPARATION :
une étape par ligne`}`
}

const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Lit la réponse d'une IA, même décorée de titres, de gras ou de puces. */
export function readRecipes(answer: string, meals: Planned[]): Draft[] {
  const found: (Omit<Draft, 'id' | 'day'> & { date: string })[] = []
  let part: 'ingredients' | 'instructions' | null = null
  for (const raw of answer.split('\n')) {
    const line = raw.replace(/\*\*|__|`/g, '').replace(/^[\s#>]+/, '').trim()
    if (!line || /^-{3,}$/.test(line)) continue
    const meal = line.match(/^repas\s*(\d{1,2}\/\d{1,2})?[^:]*:\s*(.+)$/i)
    if (meal) {
      const date = meal[1]?.split('/').map((n) => n.padStart(2, '0')).join('/') ?? ''
      found.push({ date, name: meal[2].trim().slice(0, 120), ingredients: '', instructions: '' })
      part = null
      continue
    }
    const current = found.at(-1)
    if (!current) continue
    const title = plain(line).match(/^(ingredients?|preparation|etapes)\b(\s*$|[^:]*:)/)
    if (title) part = title[1].startsWith('ingredient') ? 'ingredients' : 'instructions'
    // Accents décomposés ou non, le deux-points est au même endroit dans la ligne d'origine.
    const text = title ? line.slice(line.indexOf(':') + 1 || line.length).trim() : line
    if (!part || !text) continue
    const added = part === 'ingredients'
      ? (title ? text.split(/\s*[,;]\s+/) : [text]).map((t) => t.replace(/^[-•*]\s*/, '')).join('\n')
      : text
    current[part] += `${current[part] && '\n'}${added}`
  }

  const taken = new Set<string>()
  return found.filter((r) => r.ingredients).map(({ date, ...recipe }) => {
    const free = meals.filter((m) => !taken.has(m.day))
    const day = (free.find((m) => shortDate(m.day) === date) ?? free.find((m) => itemKey(m.name) === itemKey(recipe.name)))?.day ?? null
    if (day) taken.add(day)
    return {
      ...recipe, id: crypto.randomUUID(), day,
      ingredients: recipe.ingredients.slice(0, 4000), instructions: recipe.instructions.slice(0, 8000),
    }
  })
}

export const draftInfo = (draft: Draft) => (draft.day ? longDay(draft.day) : 'Sans soir prévu')
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`

/** Les étapes d'une préparation, une par ligne, sans le numéro ou le tiret déjà écrit. */
export const cookingSteps = (instructions: string) =>
  instructions.split('\n').map((l) => l.trim().replace(/^(?:\d+\s*[.)]\s+|[-•*]\s+|étape\s+\d+\s*[:.–-]\s*)/i, '')).filter(Boolean)
