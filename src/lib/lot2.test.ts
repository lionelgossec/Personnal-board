import { expect, test } from 'vitest'
import { describe as summary, otherSide, toProposals, type Proposal } from './assistant'
import { addDays, addMonths, eventsOn, longDay, monthOf, occursOn, weekOf } from './calendar'
import { itemKey, parseIngredient, shoppingNeeds } from './meals'
import type { Event, Member, Recipe, ShoppingItem } from './types'

test('semaines, mois et changements d’heure', () => {
  expect(weekOf('2027-01-03')).toEqual(weekOf('2026-12-28')) // dimanche et lundi de la même semaine
  expect(weekOf('2027-01-03')[0]).toBe('2026-12-28')
  expect(addDays('2027-03-27', 2)).toBe('2027-03-29')
  expect(monthOf('2027-01-15').slice(0, 5)).toEqual([null, null, null, null, '2027-01-01'])
  expect(monthOf('2028-02-10').filter(Boolean)).toHaveLength(29)
  expect(addMonths('2027-01-31', 1)).toBe('2027-02-28')
  expect(addMonths('2027-01-31', -1)).toBe('2026-12-31')
  expect(longDay('2027-01-01')).toBe('Vendredi 1er janvier')
  expect(longDay('2027-01-11')).toBe('Lundi 11 janvier')
})

test('la journée entière passe avant les heures', () => {
  const event = (id: string, start_time: string | null) => ({ id, starts_on: '2027-01-05', start_time }) as Event
  expect(eventsOn([event('b', '10:00:00'), event('a', null), event('c', '09:00:00')], '2027-01-05', []).map((e) => e.id))
    .toEqual(['a', 'c', 'b'])
})

test('chaque semaine : début, fin, vacances, séance retirée, changement d’heure', () => {
  const judo = {
    starts_on: '2027-01-04', repeat: 'weekly', repeat_until: '2027-04-12', skip_holidays: true, skipped_on: ['2027-01-25'],
  } as Event
  const holidays = [{ starts_on: '2027-02-06', ends_on: '2027-02-21' }]
  const days = Array.from({ length: 120 }, (_, i) => addDays('2026-12-28', i))
  expect(days.filter((d) => occursOn(judo, d, holidays))).toEqual([
    '2027-01-04', '2027-01-11', '2027-01-18', '2027-02-01', '2027-02-22', '2027-03-01', '2027-03-08',
    '2027-03-15', '2027-03-22', '2027-03-29', '2027-04-05', '2027-04-12',
  ])
  expect(occursOn({ ...judo, skip_holidays: false }, '2027-02-08', holidays)).toBe(true)
})

test.each([
  ['400 g pâtes', 400, 'g', 'pâtes'],
  ['1,5 kg de pommes', 1500, 'g', 'pommes'],
  ['20cl de crème', 20, 'cl', 'crème'],
  ['1 l d’eau', 100, 'cl', 'eau'],
  ['3 œufs', 3, '', 'œufs'],
  ['1 gâteau', 1, '', 'gâteau'],
  ['2 litchis', 2, '', 'litchis'],
  ['1/2 citron', 0.5, '', 'citron'],
  ['- Sel', null, '', 'Sel'],
])('ingrédient « %s »', (line, amount, unit, label) => {
  expect(parseIngredient(line)).toEqual({ amount, unit, label })
})

test('courses de la semaine : addition, pluriels, déjà dans la liste', () => {
  const recipe = (id: string, name: string, ingredients: string) => ({ id, name, ingredients }) as Recipe
  const recipes = [
    recipe('q', 'Quiche', '1 œuf\n800 g pommes de terre\n20 cl crème\nsel'),
    recipe('o', 'Omelette', '6 Œufs\n0,7 kg de pommes de terre\nSel'),
  ]
  const meals = [
    { day: '1', recipe_id: 'q', label: 'Quiche' }, { day: '2', recipe_id: 'o', label: 'Omelette' },
    { day: '3', recipe_id: null, label: 'Restaurant' }, { day: '4', recipe_id: 'q', label: 'Quiche' },
  ]
  const items = [
    { label: 'creme', quantity: '', done_at: null }, { label: 'Sel', quantity: '', done_at: 'x' },
  ] as ShoppingItem[]
  const needs = shoppingNeeds(meals, recipes, items)
  expect(needs.map((n) => [n.label, n.quantity, n.from.length, !!n.listed])).toEqual([
    ['Œuf', '8', 2, false], ['Pommes de terre', '2,3 kg', 2, false], ['Crème', '40 cl', 1, true], ['Sel', '', 2, false],
  ])
  expect(itemKey('Œufs')).toBe(itemKey('oeuf'))
})

test('assistant : personnes retrouvées sur l’appareil', () => {
  const member = (id: string, display_name: string, role: Member['role']) => ({ id, user_id: id, display_name, role })
  const me = member('1', 'Alix', 'owner'), ipad = member('3', 'iPad', 'kiosk')
  const members = [me, member('2', 'Zoé', 'adult'), ipad]
  const heard = (kind: 'event' | 'task', person: string) =>
    ({ kind, title: 'X', quantity: '', date: '2027-01-05', time: '09:00', end_time: null, person })
  const who = (kind: 'event' | 'task', person: string, from = me) => {
    const [p] = toProposals([heard(kind, person)], from, members)
    return p.kind === 'event' ? p.event.assignee_id : p.kind === 'task' ? p.task.assignee_id : undefined
  }
  expect(who('event', '')).toBe('1')
  expect(who('event', 'nous')).toBe(null)
  expect(who('event', 'zoe')).toBe('2')
  expect(who('event', 'moi', ipad)).toBe(null)
  expect(who('event', '', ipad)).toBe(null)
  expect(who('task', '')).toBe('1')
  expect(who('task', 'nous')).toBe(null)
  expect(who('task', '', ipad)).toBe(null)
  expect(who('task', 'moi')).toBe('1')
  expect(summary(toProposals([heard('event', '')], me, members)[0], members).info).toBe('Mardi 5 janvier à 09:00, pour Alix')
})

test('assistant : passer du foyer au travail et revenir', () => {
  const me = { id: '1', user_id: '1', display_name: 'Alix', role: 'owner' } as Member
  const event: Proposal = { kind: 'event', event: { title: 'Point', starts_on: '2027-01-05', start_time: '14:00', end_time: '15:00', reminder: 'hour', assignee_id: '1' } }
  const work = otherSide(event, me)
  expect(work).toMatchObject({ kind: 'work', work: { kind: 'meeting', title: 'Point', due_on: '2027-01-05', start_time: '14:00', end_time: '15:00' } })
  expect(otherSide(work, me)).toEqual(event)
  expect(otherSide({ kind: 'task', task: { title: 'Trier' } }, me)).toMatchObject({ kind: 'work', work: { kind: 'task', due_on: null, start_time: null } })
  // Un rappel du travail a une heure : sans date, il reste une tâche.
  expect(otherSide({ kind: 'task', task: { title: 'Appeler', due_on: '2027-01-05', due_time: '09:00' } }, me)).toMatchObject({ work: { kind: 'reminder', start_time: '09:00' } })
  const shopping: Proposal = { kind: 'shopping', items: [{ label: 'Lait', quantity: '' }] }
  expect(otherSide(shopping, me)).toBe(shopping)
})
