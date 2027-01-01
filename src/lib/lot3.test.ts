import { expect, test } from 'vitest'
import { asTask, byDue, canBeTask, dueHouse, houseInfo, isFinished, monthsOf } from './house'
import type { HomeItem } from './types'
import { daysOf, hoursOf, millimetres, rainNews, rainTotal, sky, skyName, type Forecast } from './weather'

const item = (fields: Partial<HomeItem>): HomeItem => ({
  id: '1', category: 'upkeep', title: 'Filtre', notes: '', assignee_id: null, also_ids: [], due_on: null, every_months: null,
  progress: 'idea', warranty_until: null, created_at: '', deleted_at: null, ...fields,
})

test('maison : à faire aujourd’hui ou en retard, le plus ancien d’abord', () => {
  const items = [item({ id: 'a', due_on: '2027-01-05' }), item({ id: 'b' }), item({ id: 'c', due_on: '2027-01-06' }), item({ id: 'd', due_on: '2026-12-30' })]
  expect(dueHouse(items, '2027-01-05').map((i) => i.id)).toEqual(['d', 'a'])
  expect([...items].sort(byDue).map((i) => i.id)).toEqual(['d', 'a', 'c', 'b'])
})

test('maison : la ligne sous le nom dit l’essentiel', () => {
  const info = (fields: Partial<HomeItem>, logs: Parameters<typeof houseInfo>[1] = []) => houseInfo(item(fields), logs, '2027-01-05')
  expect(info({ due_on: '2027-01-06', every_months: 3 })).toBe('Demain, tous les 3 mois')
  expect(info({ due_on: '2027-02-20' })).toBe('20 février')
  expect(info({ category: 'works', progress: 'doing' })).toBe('En cours')
  expect(info({ category: 'equipment', warranty_until: '2028-03-12' })).toBe('Garantie jusqu’au 12 mars 2028')
  expect(info({ category: 'equipment', warranty_until: '2026-03-12' })).toBe('Garantie finie depuis le 12 mars 2026')
  expect(info({}, [{ id: 'l', item_id: '1', done_on: '2026-10-04', note: '', created_at: 'x' }])).toBe('Fait le 4 octobre 2026')
  expect(info({})).toBe('Sans échéance')
})

test('maison : ce qui est fait une fois pour toutes quitte la liste', () => {
  const logs = [{ id: 'l', item_id: '1', done_on: '2026-10-04', note: '', created_at: 'x' }]
  expect(isFinished(item({}), [])).toBe(false)
  expect(isFinished(item({}), logs)).toBe(true)
  expect(isFinished(item({ due_on: '2027-02-20' }), logs)).toBe(false)
  expect(isFinished(item({ category: 'equipment' }), logs)).toBe(false)
  // Un chantier garde ses étapes dans l'historique sans être fini.
  expect(isFinished(item({ category: 'works', progress: 'doing' }), logs)).toBe(false)
  expect(isFinished(item({ category: 'works', progress: 'done' }), [])).toBe(true)
})

test('maison : une fiche redevient une tâche si rien ne s’y perd', () => {
  expect(canBeTask(item({ due_on: '2027-01-05', every_months: 12 }), [])).toBe(true)
  expect(canBeTask(item({ due_on: '2027-01-05', every_months: 3 }), [])).toBe(false)
  expect(canBeTask(item({ category: 'equipment', warranty_until: '2028-03-12' }), [])).toBe(false)
  expect(canBeTask(item({}), [{ id: 'l', item_id: '1', done_on: '2026-10-04', note: '', created_at: 'x' }])).toBe(false)
  for (const repeat of ['none', 'monthly', 'yearly'] as const) {
    expect(asTask(item({ due_on: '2027-01-05', every_months: monthsOf(repeat) })).repeat).toBe(repeat)
  }
  expect(monthsOf('weekly')).toBe(null)
})

/** Prévisions à partir du 5 janvier à minuit, à Paris (UTC+1), 7 jours. */
function forecast(wet: Record<number, [rain: number | null, code: number]> = {}): Forecast {
  const time = Array.from({ length: 168 }, (_, i) => new Date(Date.UTC(2027, 0, 5, i)).toISOString().slice(0, 16))
  const days = Array.from({ length: 7 }, (_, i) => `2027-01-${String(5 + i).padStart(2, '0')}`)
  return {
    utc_offset_seconds: 3600,
    current: { temperature_2m: 8, apparent_temperature: 6, weather_code: 2, wind_speed_10m: 15, is_day: 1 },
    hourly: {
      time, temperature_2m: time.map((_, i) => i), is_day: time.map(() => 1),
      precipitation_probability: time.map((_, i) => (wet[i] ? wet[i][0] : 0)), weather_code: time.map((_, i) => wet[i]?.[1] ?? 2),
    },
    daily: { time: days, weather_code: days.map(() => 3), temperature_2m_min: days.map(() => 1), temperature_2m_max: days.map(() => 9), precipitation_probability_max: days.map(() => null) },
  }
}
const ten = Date.parse('2027-01-05T10:20:00+01:00')

test('météo : 24 heures à partir de l’heure du lieu', () => {
  const hours = hoursOf(forecast(), ten)
  expect(hours).toHaveLength(24)
  expect(hours[0]).toMatchObject({ hour: '10 h', temperature: 10 })
  expect(daysOf(forecast(), ten).map((d) => d.name).slice(0, 2)).toEqual(['Aujourd’hui', 'Mercredi'])
  // Des prévisions gardées depuis la veille ne montrent pas le jour passé.
  const nextDay = daysOf(forecast(), ten + 86_400_000)
  expect(nextDay).toHaveLength(6)
  expect(nextDay[0]).toMatchObject({ name: 'Aujourd’hui', day: '2027-01-06', rain: 0 })
})

test('météo : la prochaine pluie, en clair', () => {
  expect(rainNews(forecast(), ten)).toBe('Pas de pluie prévue dans les 24 h')
  expect(rainNews(forecast({ 8: [90, 63], 19: [70, 61] }), ten)).toBe('Pluie vers 19 h')
  expect(rainNews(forecast({ 10: [90, 63] }), ten)).toBe('Pluie en ce moment')
  expect(rainNews(forecast({ 27: [40, 73] }), ten)).toBe('Neige demain vers 3 h')
  expect(rainNews(forecast({ 12: [10, 61], 15: [null, 61], 40: [90, 61] }), ten)).toBe('Pas de pluie prévue dans les 24 h')
})

test('météo : les cumuls d’eau, seulement s’il pleut', () => {
  expect([0, 0.04, 0.4, 3, 12.4].map(millimetres)).toEqual(['', '', '0,4 mm', '3 mm', '12 mm'])
  const f = forecast({ 19: [70, 61] })
  // Des prévisions gardées avant l'ajout des cumuls s'affichent sans eux.
  expect(rainTotal(f, ten)).toBe('')
  // À 10 h 20 : la valeur de 10 h est déjà tombée, celle de 10 h le lendemain compte encore.
  const fallen: Record<number, number> = { 10: 50, 19: 2.5, 34: 1.1, 35: 50 }
  f.hourly.precipitation = f.hourly.time.map((_, i) => fallen[i] ?? 0)
  f.daily.precipitation_sum = [52.5, null, 0, 0, 0, 0, 0]
  expect(rainTotal(f, ten)).toBe('3,6 mm')
  expect(hoursOf(f, ten)[9]).toMatchObject({ hour: '19 h', water: 2.5 })
  expect(daysOf(f, ten).map((d) => d.water).slice(0, 2)).toEqual([52.5, 0])
  expect(rainTotal({ ...forecast(), hourly: { ...forecast().hourly, precipitation: f.hourly.precipitation } }, ten)).toBe('')
})

test('météo : codes internationaux', () => {
  expect([0, 2, 3, 45, 53, 75, 81, 86, 95].map((c) => sky(c))).toEqual(['sun', 'partly', 'cloud', 'fog', 'rain', 'snow', 'rain', 'snow', 'storm'])
  expect(skyName(0, false)).toBe('Ciel dégagé')
})
