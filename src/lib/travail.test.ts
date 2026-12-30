import { expect, test } from 'vitest'
import { toWork } from './assistant'
import type { Event, WorkItem } from './types'
import { alertText, blankWork, countdown, duration, homeWork, nextToday, quietMinutes, sortWork, suggest, tidyWork, workInfo } from './work'

const now = '2027-01-05' // un mardi
const item = (fields: Partial<WorkItem>): WorkItem => ({ ...blankWork, id: fields.title ?? 'x', title: 'x', done_at: null, created_at: '', deleted_at: null, ...fields })
const report = item({ title: 'Rapport', kind: 'document', due_on: '2027-01-08', start_time: '17:00:00' })
const event = (fields: Partial<Event>): Event => ({
  id: 'e', title: 'e', assignee_id: null, also_ids: [], starts_on: '2027-01-06', start_time: '09:00:00', end_time: '12:30:00', reminder: 'none',
  repeat: 'none', repeat_until: null, skip_holidays: false, skipped_on: [], created_at: '', deleted_at: null, ...fields,
})
const names = (items: WorkItem[]) => items.map((i) => i.title)

test('chaque élément va dans la bonne liste', () => {
  const lists = sortWork([
    report,
    item({ title: 'réunion', kind: 'meeting', due_on: now, start_time: '10:00:00' }),
    item({ title: 'rappel', kind: 'reminder', due_on: now, start_time: '09:00:00' }),
    item({ title: 'réunion passée', kind: 'meeting', due_on: '2027-01-04', start_time: '10:00:00' }),
    item({ title: 'rappel oublié', kind: 'reminder', due_on: '2027-01-04', start_time: '10:00:00' }),
    item({ title: 'sans date' }),
    item({ title: 'demain', due_on: '2027-01-06' }),
    item({ title: 'dans un mois', kind: 'document', due_on: '2027-02-05' }),
    item({ title: 'fini', done_at: '2027-01-05T08:00:00Z' }),
    item({ title: 'vieux', kind: 'focus', due_on: '2026-12-01', start_time: '10:00:00' }),
    item({ title: 'écrire', kind: 'focus', due_on: '2027-01-06', start_time: '09:00:00' }),
    item({ title: 'réunion demain', kind: 'meeting', due_on: '2027-01-06', start_time: '08:00:00' }),
  ], now, '10:30')
  expect(names(lists.focus)).toEqual(['écrire'])
  expect(names(lists.meetings)).toEqual(['réunion', 'réunion demain'])
  expect(names(sortWork([item({ title: 'réunion', kind: 'meeting', due_on: now, start_time: '10:00:00' })], now, '11:00').meetings)).toEqual([])
  expect(names(lists.todo)).toEqual(['rappel oublié', 'rappel', 'demain', 'Rapport', 'dans un mois', 'sans date'])
  expect(names(lists.over)).toEqual(['fini', 'réunion passée'])
})

test('l’accueil ne montre que ce qui vient encore aujourd’hui', () => {
  const items = [
    item({ title: 'finie', kind: 'meeting', due_on: now, start_time: '08:00:00', end_time: '08:30:00' }),
    item({ title: 'en cours', kind: 'focus', due_on: now, start_time: '08:00:00', minutes: 90 }),
    item({ title: 'après', kind: 'reminder', due_on: now, start_time: '16:30:00' }),
    item({ title: 'journée', kind: 'meeting', due_on: now }),
  ]
  expect(names(nextToday(items, '09:00', now))).toEqual(['en cours', 'après'])
})

test('les tâches du travail vont dans le « À faire » de l’accueil', () => {
  const task = (title: string, due_on: string | null) => item({ title, due_on })
  expect(names(homeWork([
    task('aujourd’hui', now), task('sans date', null), task('plus tard', '2027-02-01'), task('retard', '2027-01-02'), { ...task('faite', now), done_at: now },
    report, item({ title: 'loin', kind: 'document', due_on: '2027-01-09' }), item({ title: 'réunion', kind: 'meeting', due_on: now }),
    item({ title: 'rappel à venir', kind: 'reminder', due_on: now, start_time: '15:00:00' }), item({ title: 'rappel passé', kind: 'reminder', due_on: now, start_time: '08:00:00' }),
  ], '12:00', now))).toEqual(['retard', 'aujourd’hui', 'rappel passé', 'Rapport', 'plus tard', 'sans date'])
})

test('les textes disent la date, le temps prévu et les alertes à venir', () => {
  const focus = item({ title: 'Écrire', kind: 'focus', due_on: '2027-01-06', start_time: '10:00:00', target_id: 'Rapport' })
  expect(workInfo(report, [report, focus], now)).toBe('À rendre vendredi 8 janvier à 17:00, 1 h 30 de prévu')
  expect(workInfo(focus, [report, focus], now)).toBe('Demain, 1 h 30, pour Rapport')
  expect([countdown('2027-01-02', now), countdown('2027-01-04', now), countdown('2027-01-08', now)]).toEqual(['Retard 3 j', 'Hier', '3 jours'])
  expect([duration(25), duration(120), duration(65)]).toEqual(['25 min', '2 h', '1 h 05'])
  // Paliers d'Android : 15, 30, 45, 60, puis d'heure en heure.
  expect([1, 15, 44, 60, 61, 75, 120, 121].map(quietMinutes)).toEqual([15, 15, 45, 60, 120, 120, 120, 180])
  const noon = new Date(2027, 0, 5, 12)
  expect(alertText({ ...report, alert_days: [7, 3, 0] }, noon)).toBe('Rappel à 8 h : vendredi 8 janvier.')
  expect(alertText({ ...report, alert_days: [3, 1] }, new Date(2027, 0, 5, 7))).toBe('Rappel à 8 h : mardi 5 janvier, jeudi 7 janvier.')
  expect(alertText({ ...report, alert_days: [7] }, noon)).toBe('')
})

test('propose un temps libre avant un document à rendre, en évitant l’agenda et le week-end', () => {
  const free = (items: WorkItem[], events: Event[] = [], refused: string[] = []) => suggest(items, events, [], refused, now)
  expect(free([report])).toMatchObject({ kind: 'focus', day: '2027-01-06', start: '09:00', end: '10:30' })
  const meeting = item({ title: 'm', kind: 'meeting', due_on: '2027-01-06', start_time: '14:00:00' })
  expect(free([report, meeting], [event({})])).toMatchObject({ day: '2027-01-06', start: '15:00' })
  // Une journée entière au travail bloque le jour ; dans l'agenda du foyer, un anniversaire non.
  expect(free([report, { ...meeting, start_time: null }], [event({ start_time: null, end_time: null })])).toMatchObject({ day: '2027-01-07', start: '09:00' })
  expect(free([{ ...report, due_on: '2027-01-06' }])).toBe(null)
  expect(free([{ ...report, due_on: '2027-01-13' }])).toBe(null)
  expect(free([report], [], ['focus-Rapport'])).toBe(null)
  expect(free([report, item({ title: 'f', kind: 'focus', due_on: '2027-01-05', start_time: '10:00', target_id: 'Rapport', done_at: 'x' })])).toBe(null)
  expect(suggest([{ ...report, due_on: '2027-01-11' }], [], [], [], '2027-01-08')).toBe(null)
})

test('propose de relancer une réponse attendue en retard, pas celle qu’on doit', () => {
  const answer = item({ title: 'Devis', kind: 'answer', due_on: '2027-01-04' })
  expect(suggest([answer], [], [], [], now)).toMatchObject({ kind: 'chase' })
  expect(suggest([{ ...answer, waiting: false }], [], [], [], now)).toBe(null)
  expect(suggest([answer], [], [], ['chase-Devis-2027-01-04'], now)).toBe(null)
})

test('changer de type ne laisse rien d’incohérent ; la dictée remplit le reste', () => {
  expect(tidyWork({ ...blankWork, kind: 'task', title: ' x ', due_on: now, start_time: '10:00', end_time: '11:00', place: 'ici', target_id: 'r' }))
    .toMatchObject({ title: 'x', start_time: null, end_time: null, place: '', target_id: null })
  expect(tidyWork({ ...blankWork, kind: 'meeting', due_on: now, start_time: '10:00:00', end_time: '11:00' })).toMatchObject({ start_time: '10:00', end_time: '11:00' })
  expect(toWork([{ kind: 'focus', title: 'Écrire', date: now, time: '09:00', end_time: null, minutes: 45, place: '', alert_days: [3, 1, 0], waiting: true }]))
    .toEqual([{ kind: 'work', work: { ...blankWork, kind: 'focus', title: 'Écrire', due_on: now, start_time: '09:00', minutes: 45 } }])
})
