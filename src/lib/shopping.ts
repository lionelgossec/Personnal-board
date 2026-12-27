import type { ShoppingItem } from './types'

/** À acheter d'abord (les derniers ajouts en haut), puis les articles cochés. */
export function sortItems(items: ShoppingItem[]) {
  return [...items].sort((a, b) => {
    if (!a.done_at !== !b.done_at) return a.done_at ? 1 : -1
    if (a.done_at && b.done_at) return a.done_at > b.done_at ? -1 : 1
    return a.created_at > b.created_at ? -1 : 1
  })
}

export const toBuy = (items: ShoppingItem[]) => sortItems(items).filter((i) => !i.done_at)

export function listAsText(items: ShoppingItem[]) {
  return toBuy(items)
    .map((i) => `- ${i.label}${i.quantity ? ` (${i.quantity})` : ''}`)
    .join('\n')
}
