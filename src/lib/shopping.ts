import { itemKey } from './meals'
import type { ShoppingItem } from './types'

/** Les rayons, dans l'ordre d'un magasin, avec ce qu'on y trouve. */
const aisles: [name: string, products: string][] = [
  ['Fruits et légumes', `fruit, légume, pomme, poire, banane, orange, clémentine, mandarine, citron, raisin, fraise, framboise, cerise, pêche,
    abricot, prune, kiwi, ananas, mangue, melon, pastèque, avocat, tomate, concombre, courgette, aubergine, poivron, carotte, patate,
    pomme de terre, oignon, échalote, ail, poireau, chou, brocoli, épinard, salade, laitue, endive, radis, navet, betterave, céleri, fenouil,
    champignon, courge, potiron, potimarron, butternut, haricot vert, petits pois, persil, basilic, coriandre, ciboulette, menthe, gingembre,
    asperge, artichaut, noix, noisette`],
  ['Boulangerie', 'pain, baguette, brioche, croissant, viennoiserie, biscotte, burger, wrap, tortilla'],
  ['Viande et poisson', `viande, poulet, bœuf, porc, veau, agneau, dinde, canard, steak, escalope, rôti, saucisse, merguez, chipolata, lardon,
    jambon, bacon, saucisson, chorizo, pâté de campagne, poisson, saumon, truite, cabillaud, colin, crevette, moule, surimi`],
  ['Frais', `lait, beurre, margarine, crème, œuf, yaourt, fromage, gruyère, emmental, comté, mozzarella, parmesan, chèvre, camembert, feta,
    raclette, petit suisse, skyr, dessert, tofu, pâte brisée, pâte feuilletée, pâte sablée, pâte à pizza, ravioli, gnocchi`],
  ['Épicerie', `pâte, riz, semoule, quinoa, boulgour, lentille, pois chiche, haricot, farine, sucre, sel, poivre, épice, curry, cumin, paprika,
    huile, vinaigre, moutarde, mayonnaise, ketchup, sauce, bouillon, conserve, thon, maïs, olive, cornichon, levure, chocolat, cacao, café, thé,
    tisane, infusion, céréale, muesli, flocon, miel, confiture, compote, biscuit, gâteau, bonbon, chips, cacahuète, amande, crème de marron,
    lait de coco, coulis, soupe, purée, pesto`],
  ['Boissons', 'eau, jus, soda, coca, sirop, limonade, bière, vin, champagne, cidre, boisson'],
  ['Surgelés', 'surgelé, glace, sorbet, frite, pizza'],
  ['Hygiène et maison', `lessive, adoucissant, savon, gel douche, shampoing, shampooing, dentifrice, brosse, déodorant, coton, mouchoir, papier,
    essuie, sopalin, éponge, liquide vaisselle, pastille, javel, nettoyant, sac, couche, lingette, serviette, crème solaire, rasoir, pansement,
    film alimentaire, ampoule, pile, bougie`],
  ['Animaux', 'croquette, litière, pâtée, chat, chien'],
]
const OTHER = 'Autres'
const known = new Map(aisles.flatMap(([name, products]) => products.split(',').map((p): [string, string] => [itemKey(p.trim()), name])))

/** En français, le nom vient d'abord : le premier produit connu décide (« jus de pomme » est une boisson). */
export function aisleOf(label: string) {
  const words = itemKey(label).split(/[ -]/)
  if (words.some((w) => /^surgelee?$/.test(w))) return 'Surgelés'
  for (let start = 0; start < words.length; start++) {
    for (let size = 3; size > 0; size--) {
      const found = known.get(words.slice(start, start + size).join(' '))
      if (found) return found
    }
  }
  return OTHER
}

/** À acheter d'abord (les derniers ajouts en haut), puis les articles cochés. */
export function sortItems(items: ShoppingItem[]) {
  return [...items].sort((a, b) => {
    if (!a.done_at !== !b.done_at) return a.done_at ? 1 : -1
    if (a.done_at && b.done_at) return a.done_at > b.done_at ? -1 : 1
    // Ajoutés ensemble, par exemple depuis les menus : par ordre alphabétique.
    if (a.created_at === b.created_at) return a.label.localeCompare(b.label, 'fr')
    return a.created_at > b.created_at ? -1 : 1
  })
}

export const toBuy = (items: ShoppingItem[]) => sortItems(items).filter((i) => !i.done_at)

/** Ce qui reste à acheter, rayon par rayon. */
export function byAisle(items: ShoppingItem[]): [string, ShoppingItem[]][] {
  const left = toBuy(items)
  return [...aisles.map(([name]) => name), OTHER]
    .map((name): [string, ShoppingItem[]] => [name, left.filter((i) => aisleOf(i.label) === name)])
    .filter(([, list]) => list.length)
}

export function listAsText(items: ShoppingItem[]) {
  return byAisle(items).flatMap(([, list]) => list)
    .map((i) => `- ${i.label}${i.quantity ? ` (${i.quantity})` : ''}`)
    .join('\n')
}
