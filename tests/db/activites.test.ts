import { afterAll, beforeAll, expect, test } from 'vitest'
import { occursOn } from '../../src/lib/calendar'
import { createDatabase, type Database } from './database'

let db: Database
let owner: string, adult: string, kiosk: string, outsider: string, nobody: string

beforeAll(async () => {
  db = await createDatabase('test_activites')
  ;({ owner, adult, kiosk, outsider, nobody } = await db.fourAccounts())
  await db.pool.query(`update households set school_zone = 'C' where name = 'Foyer'`)
  await db.as(owner, `select save_push_subscription('https://push.example/a', 'p', 'a')`)
})
afterAll(() => db.close())

const holidays = async (user: string) =>
  (await db.as(user, 'select starts_on::text, ends_on::text from school_holidays order by 1')).rows
const claim = async () => (await db.as(null, 'select title, is_today from claim_event_reminders()', [], 'service_role')).rows

test('chacun lit les vacances de la zone de son foyer, sans rien y changer', async () => {
  for (const user of [owner, adult, kiosk]) expect(await holidays(user)).toHaveLength(11)
  expect(await holidays(owner)).toContainEqual({ starts_on: '2027-02-06', ends_on: '2027-02-21' })
  for (const user of [outsider, nobody]) expect(await holidays(user)).toEqual([])
  await expect(db.as(owner, `delete from school_holidays`)).rejects.toThrow(/permission denied/)
  await expect(db.as(owner, `update households set school_zone = 'A'`)).rejects.toThrow(/permission denied/)
})

test('la base et l’application calculent les mêmes jours', async () => {
  await db.as(owner, `insert into events (title, starts_on, start_time, repeat, skip_holidays, repeat_until) values
    ('Judo', '2027-01-05', '18:15', 'weekly', true, null), ('Chant', '2027-01-09', '10:00', 'weekly', false, '2027-06-05'),
    ('Unique', '2027-02-09', null, 'none', false, null)`)
  await db.as(adult, `update events set skipped_on = '{2027-03-02}' where title = 'Judo'`)
  const off = await holidays(owner)
  const events = (await db.as(owner, `select title, starts_on::text, repeat, repeat_until::text, skip_holidays, skipped_on::text[] from events`)).rows
  const { rows } = await db.pool.query(`select e.title, array_agg(d::date::text order by d) as days
    from events e, generate_series('2026-12-01'::date, '2028-06-30', '1 day') d where private.occurs_on(e, d::date) group by 1`)
  expect(rows).toHaveLength(3)
  for (const { title, days } of rows) {
    const all: string[] = []
    for (let t = Date.parse('2026-12-01'); t <= Date.parse('2028-06-30'); t += 86_400_000) all.push(new Date(t).toISOString().slice(0, 10))
    expect(all.filter((d) => occursOn(events.find((e) => e.title === title), d, off)), title).toEqual(days)
  }
  const judo = rows.find((r) => r.title === 'Judo').days
  expect(judo.slice(0, 6)).toEqual(['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26', '2027-02-02', '2027-02-23'])
  expect(judo).not.toContain('2027-03-02')
})

test('rappel chaque semaine, sauf séance retirée ou vacances', async () => {
  await db.pool.query('delete from events')
  await db.pool.query(`insert into events (household_id, title, starts_on, start_time, repeat, skip_holidays, reminder, due_set_at)
    select h.id, 'Judo', x::date - 14, x::time, 'weekly', true, 'hour', now() - interval '20 days'
    from households h, (select date_trunc('minute', now() at time zone 'Europe/Paris') + interval '59 minutes' as x) d where h.name = 'Foyer'`)
  await db.pool.query(`delete from school_holidays where zone = 'C'`)
  const again = () => db.pool.query('update events set reminded_for = null')
  const day = `(now() at time zone 'Europe/Paris' + interval '59 minutes')::date`
  const today = (await db.pool.query(`select ${day} = (now() at time zone 'Europe/Paris')::date as t`)).rows[0].t
  // Le rappel de la semaine passée ne bloque pas celui-ci.
  await db.pool.query(`update events set reminded_for = now() - interval '7 days'`)
  expect(await claim()).toEqual([{ title: 'Judo', is_today: today }])
  expect(await claim()).toEqual([])
  await again()
  await db.pool.query(`insert into school_holidays values ('C', ${day}, ${day})`)
  expect(await claim()).toEqual([])
  await db.pool.query(`delete from school_holidays where zone = 'C'`)
  await db.pool.query(`update events set skipped_on = array[${day}]`)
  expect(await claim()).toEqual([])
})

test('sauvegarde : la répétition revient, une ancienne sauvegarde reste lisible', async () => {
  await db.pool.query('delete from events')
  await db.as(owner, `insert into events (title, starts_on, repeat, skip_holidays, repeat_until) values ('Judo', '2027-01-05', 'weekly', true, '2027-06-30')`)
  await db.as(owner, `update events set skipped_on = '{2027-01-12}'`)
  const saved = (await db.as(null, 'select export_backup() as b', [], 'service_role')).rows[0].b
  const read = async () => (await db.pool.query('select repeat, skip_holidays, repeat_until::text, skipped_on::text[] from events')).rows
  const before = await read()
  await db.pool.query(`update events set repeat = 'none', repeat_until = null, skip_holidays = false, skipped_on = '{}'`)
  await db.as(owner, 'select restore_backup($1)', [saved])
  expect(await read()).toEqual(before)
  for (const key of ['repeat', 'skip_holidays', 'repeat_until', 'skipped_on']) delete saved.events[0][key]
  await db.as(owner, 'select restore_backup($1)', [saved])
  expect(await read()).toEqual([{ repeat: 'none', skip_holidays: false, repeat_until: null, skipped_on: [] }])
})
