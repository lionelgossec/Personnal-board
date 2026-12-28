import { afterAll, beforeAll, expect, test } from 'vitest'
import { createDatabase, type Database } from './database'

let db: Database
let owner: string, adult: string, kiosk: string, outsider: string, nobody: string

beforeAll(async () => {
  db = await createDatabase('test_maison')
  ;({ owner, adult, kiosk, outsider, nobody } = await db.fourAccounts())
  await db.pool.query(`insert into push_subscriptions (member_id, endpoint, p256dh, auth)
    select id, 'https://push.example/' || id, 'x', 'x' from members where role <> 'kiosk'`)
})
afterAll(() => db.close())

const today = async (plus = '0 days') =>
  (await db.pool.query(`select ((now() at time zone 'Europe/Paris')::date + $1::interval)::date::text as d`, [plus])).rows[0].d as string
const add = async (user: string, title: string, due: string | null = null, every: number | null = null) =>
  (await db.as(user, `insert into home_items (category, title, due_on, every_months) values ('upkeep', $1, $2, $3) returning id`, [title, due, every])).rows[0].id as string
const complete = async (user: string | { sub: string; client_id: string }, id: string, note = '') =>
  (await db.as(user, 'select log_id, next_due_on::text from complete_home_item($1, $2)', [id, note])).rows[0]
const dueOn = async (id: string) => (await db.pool.query('select due_on::text from home_items where id = $1', [id])).rows[0].due_on
const claimed = async () =>
  (await db.as(null, 'select title from claim_due_reminders()', [], 'service_role')).rows.map((r) => r.title).sort()

test('isolation : un autre foyer, un inconnu ou Claude ne voient et ne changent rien', async () => {
  const id = await add(owner, 'Chaudière', '2027-01-20', 12)
  await complete(owner, id, 'Révision')
  await db.as(owner, `insert into weather_places (name, latitude, longitude) values ('Ici', 1, 2)`)
  expect((await db.as(adult, 'select 1 from home_items')).rowCount).toBe(1)
  for (const user of [outsider, nobody, { sub: owner, client_id: 'claude' }]) {
    for (const table of ['home_items', 'home_logs', 'weather_places']) {
      expect((await db.as(user, `select 1 from ${table}`)).rowCount).toBe(0)
    }
    expect((await db.as(user, `update home_items set title = 'x'`)).rowCount).toBe(0)
    expect((await db.as(user, 'delete from weather_places')).rowCount).toBe(0)
    await expect(db.as(user, 'select complete_home_item($1)', [id])).rejects.toThrow(/n'existe plus/)
  }
  await expect(db.as(null, 'select 1 from home_items', [], 'anon')).rejects.toThrow(/permission denied/)
  await expect(db.as(nobody, `insert into home_items (category, title) values ('pool', 'x')`)).rejects.toThrow()
  await expect(db.as(owner, `insert into home_logs (household_id, item_id, done_on) select household_id, id, now() from home_items`)).rejects.toThrow(/permission denied/)
})

test('l’accès Foyer ajoute et coche, sans modifier', async () => {
  const id = await add(kiosk, 'Filtre', await today(), 1)
  await complete(kiosk, id)
  expect((await db.as(kiosk, `update home_items set title = 'x' where id = $1`, [id])).rowCount).toBe(0)
  await expect(db.as(kiosk, `insert into weather_places (name, latitude, longitude) values ('x', 1, 2)`)).rejects.toThrow(/row-level/)
  await db.as(adult, 'update home_items set deleted_at = now() where id = $1', [id])
  expect((await db.as(kiosk, 'select 1 from home_logs where item_id = $1', [id])).rowCount).toBe(0)
  expect((await db.as(adult, 'select 1 from home_logs where item_id = $1', [id])).rowCount).toBe(1)
  await expect(complete(owner, id)).rejects.toThrow(/n'existe plus/)
})

test('« C’est fait » compte à partir d’aujourd’hui, et s’annule', async () => {
  const late = await today('-20 days')
  const id = await add(owner, 'Haie', late, 6)
  const done = await complete(adult, id, ' Devant ')
  expect(done.next_due_on).toBe(await today('6 months'))
  expect((await db.as(owner, 'select done_on::text, note from home_logs where item_id = $1', [id])).rows)
    .toEqual([{ done_on: await today(), note: 'Devant' }])
  await expect(db.as(outsider, 'select undo_home_log($1)', [done.log_id])).rejects.toThrow(/Trop tard/)
  await db.as(owner, 'select undo_home_log($1)', [done.log_id])
  expect(await dueOn(id)).toBe(late)
  expect((await db.pool.query('select 1 from home_logs where item_id = $1', [id])).rowCount).toBe(0)

  // Une seule fois : plus d'échéance ensuite. Un ancien passage ne s'annule plus.
  const once = await add(owner, 'Ramonage', late)
  const { log_id, next_due_on } = await complete(owner, once)
  expect(next_due_on).toBe(null)
  await db.pool.query(`update home_logs set created_at = now() - interval '1 hour' where id = $1`, [log_id])
  await expect(db.as(owner, 'select undo_home_log($1)', [log_id])).rejects.toThrow(/Trop tard/)
})

test('rappel à 8 h, une seule fois, avec les tâches, et réessai possible', async () => {
  await db.pool.query('delete from home_items')
  // « 8 h » est ramené à maintenant en déplaçant le fuseau du foyer.
  const hour = new Date().getUTCHours()
  const shift = ((8 - hour + 36) % 24) - 12
  await db.pool.query(`update households set timezone = $1`, [`Etc/GMT${shift > 0 ? '-' : '+'}${Math.abs(shift)}`])
  const id = await add(owner, 'Eau de la piscine')
  await db.as(owner, `insert into home_items (category, title) values ('garden', 'Sans date')`)
  await db.as(owner, `insert into tasks (title) values ('Poubelles')`)
  const local = `(now() at time zone (select timezone from households limit 1))::date`
  await db.pool.query(`update home_items set due_on = ${local}, due_set_at = now() - interval '1 day' where id = $1`, [id])
  await db.pool.query(`update tasks set due_on = ${local}, due_set_at = now() - interval '1 day'`)
  expect(await claimed()).toEqual(['Eau de la piscine', 'Eau de la piscine', 'Poubelles', 'Poubelles'])
  expect(await claimed()).toEqual([])
  await db.as(null, 'select release_reminders($1)', [[id]], 'service_role')
  expect(await claimed()).toEqual(['Eau de la piscine', 'Eau de la piscine'])
  await db.as(null, 'select release_reminders($1)', [[id]], 'service_role')
  await complete(owner, id)
  expect(await claimed()).toEqual([])
  await db.pool.query(`update households set timezone = 'Europe/Paris'`)
})

test('sauvegarde : fiches, historique et lieux reviennent ; une ancienne sauvegarde n’y touche pas', async () => {
  await db.pool.query('delete from home_items')
  const id = await add(owner, 'Chaudière', '2027-01-20', 12)
  await complete(owner, id, 'Révision')
  const saved = (await db.as(null, 'select export_backup() as b', [], 'service_role')).rows[0].b
  const read = async () => (await db.pool.query(`select title, due_on::text, every_months, note from home_items i
    join home_logs l on l.item_id = i.id where deleted_at is null
    union all select name, null, null, null from weather_places order by 1`)).rows
  const before = await read()
  expect(before).toHaveLength(2)
  await db.pool.query('delete from home_items; delete from weather_places')
  await expect(db.as(adult, 'select restore_backup($1)', [saved])).rejects.toThrow(/responsable/)
  await db.as(owner, 'select restore_backup($1)', [saved])
  expect(await read()).toEqual(before)
  const added = await add(owner, 'Ajoutée après')
  for (const key of ['home_items', 'home_logs', 'weather_places']) delete saved[key]
  await db.as(owner, 'select restore_backup($1)', [saved])
  expect((await db.pool.query('select 1 from home_items where deleted_at is null')).rowCount).toBe(2)
  await db.pool.query(`update home_items set deleted_at = now() - interval '31 days' where id = $1`, [added])
  await db.pool.query('select private.purge_trash()')
  expect((await db.pool.query('select 1 from home_items')).rowCount).toBe(1)
})
