import { expect, test } from 'vitest'
import { askText, needsNothing, readRecipes } from './recipes'

const meals = [
  { day: '2027-01-05', name: 'Pâtes carbonara' },
  { day: '2027-01-06', name: 'Curry de poulet' },
  { day: '2027-01-09', name: 'Restaurant' },
]

test('le texte dit le nécessaire, et la forme attendue change avec l’IA', () => {
  const known = [{ day: '2027-01-07', name: 'Quiche', ingredients: '3 œufs\n1 pâte brisée\n' }, ...meals]
  const claude = askText(known, 4, 'Claude')
  expect(claude).toContain('pour 4 personnes')
  expect(claude).toContain('- Mardi 5 janvier 2027 : Pâtes carbonara\n')
  expect(claude).toContain('Quiche (j’ai déjà la recette : 3 œufs, 1 pâte brisée)')
  expect(claude).toContain('Restaurant (rien à acheter)')
  expect(claude).toContain('avec le connecteur')
  expect(askText(meals, 4, 'Gemini')).toContain('REPAS jj/mm')
})

test('lit une réponse propre ou décorée', () => {
  const day = (answer: string) => readRecipes(answer, meals).map(({ id, ...r }) => r)
  expect(day('REPAS 05/01 : Carbonara\nINGRÉDIENTS :\n400 g pâtes\n4 œufs\nPRÉPARATION :\nCuire.\nMélanger.')).toEqual([
    { day: '2027-01-05', name: 'Carbonara', ingredients: '400 g pâtes\n4 œufs', instructions: 'Cuire.\nMélanger.' },
  ])
  expect(day(`Voici tes recettes :

---
### **REPAS 6/1 : Curry coco**
**Ingrédients (4 personnes) :**
* 600 g poulet
- sel
**Préparation**
1. Mijoter 20 min : doucement.

## Repas : pâtes carbonara
Ingrédients : 400 g pâtes, 4 œufs
Préparation : Cuire.
REPAS 12/12 : Inconnu
INGRÉDIENTS :
1 radis`)).toEqual([
    { day: '2027-01-06', name: 'Curry coco', ingredients: '600 g poulet\nsel', instructions: '1. Mijoter 20 min : doucement.' },
    { day: '2027-01-05', name: 'pâtes carbonara', ingredients: '400 g pâtes\n4 œufs', instructions: 'Cuire.' },
    { day: null, name: 'Inconnu', ingredients: '1 radis', instructions: '' },
  ])
  expect(day('Désolé, je ne peux pas.')).toEqual([])
})

test('deux recettes pour le même soir : une seule y est placée', () => {
  const twice = 'REPAS 05/01 : A\nINGRÉDIENTS :\nsel\nREPAS 05/01 : B\nINGRÉDIENTS :\nsel'
  expect(readRecipes(twice, meals).map((r) => r.day)).toEqual(['2027-01-05', null])
})

test('repas sans courses', () => {
  for (const label of ['Restaurant', 'Restes', 'resto avec Papi']) expect(needsNothing(label), label).toBe(true)
  for (const label of ['Croque-monsieur', 'Gratin']) expect(needsNothing(label), label).toBe(false)
})
