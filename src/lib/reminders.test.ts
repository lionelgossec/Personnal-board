import { expect, test } from 'vitest'
import { reminderText, toggleReminder } from './reminders'
import type { Alert } from './types'

const options = ['none', 'quarter', 'hour', 'eve']
const tap = (value: Alert, choice: string) => toggleReminder(value, choice, options)

test('un appui ajoute ou retire un rappel, « Aucun » remplace tout', () => {
  expect(tap('hour', 'eve')).toBe('hour+eve')
  expect(tap('eve', 'hour')).toBe('hour+eve')
  expect(tap('hour+eve', 'quarter')).toBe('quarter+hour+eve')
  expect(tap('hour+eve', 'hour')).toBe('eve')
  expect(tap('eve', 'eve')).toBe('none')
  expect(tap('none', 'eve')).toBe('eve')
  expect(tap('quarter+hour+eve', 'none')).toBe('none')
})

test('les rappels se disent dans l’ordre où ils arrivent', () => {
  expect(reminderText('none', true)).toBe('')
  expect(reminderText('hour', true)).toBe('Rappel une heure avant.')
  expect(reminderText('hour+eve', true)).toBe('Rappels la veille à 18 h et une heure avant.')
  expect(reminderText('quarter+hour+eve', true)).toBe('Rappels la veille à 18 h, une heure avant et 15 minutes avant.')
  expect(reminderText('quarter+hour', false)).toBe('Rappel à 8 h ce jour-là.')
  expect(reminderText('hour+eve', false)).toBe('Rappels la veille à 18 h et à 8 h ce jour-là.')
})
