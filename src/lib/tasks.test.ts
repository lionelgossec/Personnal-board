import { expect, test } from 'vitest'
import { aisleOf, byAisle, listAsText, sortItems } from './shopping'
import { byUrgency, dayLabel, dueLabel, isOverdue, localDay } from './tasks'
import type { ShoppingItem, Task } from './types'

const now = new Date(2026, 11, 22, 18, 30) // mardi 22 décembre 2026, 18 h 30
const task = (fields: Partial<Task>): Task => ({
  id: '1', title: 'T', notes: '', assignee_id: null, priority: 'normal', due_on: null, due_time: null,
  repeat: 'none', done_at: null, last_done_at: null, created_at: '2026-12-01', deleted_at: null, ...fields,
})
const item = (fields: Partial<ShoppingItem>): ShoppingItem => ({
  id: '1', label: 'Pain', quantity: '', done_at: null, created_at: '1', deleted_at: null, ...fields,
})

test('dates en clair', () => {
  const today = localDay(now)
  expect(today).toBe('2026-12-22')
  expect(dayLabel('2026-12-22', today)).toBe('Aujourd’hui')
  expect(dayLabel('2026-12-23', today)).toBe('Demain')
  expect(dayLabel('2026-12-26', today)).toBe('Samedi')
  expect(dayLabel('2026-12-29', today)).toBe('29 décembre')
  expect(dayLabel('2027-01-02', today)).toBe('2 janvier 2027')
})

test('échéance et répétition', () => {
  expect(dueLabel(task({}), now)).toBe('Sans date')
  expect(dueLabel(task({ due_on: '2026-12-22', due_time: '20:00:00', repeat: 'weekly' }), now))
    .toBe('Aujourd’hui à 20:00, chaque mardi')
})

test('retard', () => {
  expect(isOverdue(task({ due_on: '2026-12-21' }), now)).toBe(true)
  expect(isOverdue(task({ due_on: '2026-12-22' }), now)).toBe(false)
  expect(isOverdue(task({ due_on: '2026-12-22', due_time: '18:00:00' }), now)).toBe(true)
  expect(isOverdue(task({ due_on: '2026-12-22', due_time: '19:00:00' }), now)).toBe(false)
  expect(isOverdue(task({ due_on: '2026-12-21', done_at: 'x' }), now)).toBe(false)
  expect(dueLabel(task({ due_on: '2026-12-21' }), now)).toMatch(/^En retard depuis hier/)
  expect(dueLabel(task({ due_on: '2026-12-19' }), now)).toMatch(/^En retard depuis 3 jours/)
  expect(dueLabel(task({ due_on: '2026-12-22', due_time: '18:00' }), now)).toBe('En retard, aujourd’hui à 18:00')
})

test('ordre des tâches', () => {
  const list = [
    task({ id: 'sans date' }),
    task({ id: 'demain', due_on: '2026-12-23' }),
    task({ id: 'normale', due_on: '2026-12-22', due_time: '08:00' }),
    task({ id: 'importante', due_on: '2026-12-22', priority: 'high' }),
  ]
  expect(list.sort(byUrgency).map((t) => t.id)).toEqual(['importante', 'normale', 'demain', 'sans date'])
})

test('liste de courses : ordre et copie', () => {
  const list = [
    item({ id: 'a', label: 'Pain', quantity: '2', created_at: '1' }),
    item({ id: 'b', label: 'Lessive', done_at: '5', created_at: '3' }),
    item({ id: 'c', label: 'Café', created_at: '2' }),
  ]
  expect(sortItems(list).map((i) => i.id)).toEqual(['c', 'a', 'b'])
  expect(listAsText(list)).toBe('- Pain (2)\n- Café') // dans l’ordre des rayons
})

test('rayons du magasin', () => {
  const same = (a: string, b: string) => expect(aisleOf(a)).toBe(aisleOf(b))
  same('Pommes', 'courgettes')
  same('Beurre', 'yaourts')
  same('Lessive', 'éponges')
  expect(aisleOf('Truc introuvable')).toBe(aisleOf('Machin'))
  expect(byAisle([]).length).toBe(0)
})
