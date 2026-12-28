import { afterAll, beforeAll, expect, test } from 'vitest'
import { createDatabase, type Database } from './database'

let db: Database
let owner: string, adult: string, kiosk: string, outsider: string, nobody: string

beforeAll(async () => {
  db = await createDatabase('test_claude')
  ;({ owner, adult, kiosk, outsider, nobody } = await db.fourAccounts())
})
afterAll(() => db.close())

const add = (user: string, items: unknown[]) =>
  db.as(null, 'select add_from_claude($1, $2) as n', [user, JSON.stringify(items)], 'service_role')
const memberId = async (user: string) =>
  (await db.pool.query('select id from members where user_id = $1', [user])).rows[0].id
const count = async () =>
  (await db.pool.query('select (select count(*) from events) + (select count(*) from tasks) + (select count(*) from shopping_items) as n')).rows[0].n

/** Avec le jeton remis à Claude : la personne, plus le `client_id` de l'application. */
const withClaudeToken = (user: string, sql: string, values: unknown[] = []) =>
  db.as({ sub: user, client_id: 'claude' }, sql, values)

test('ajoute dans le bon foyer, pour la bonne personne', async () => {
  const { rows } = await add(owner, [
    { kind: 'event', title: ' Garage ', date: '2099-01-05', time: '09:00', end_time: '10:00' },
    { kind: 'event', title: 'Cinéma', date: '2099-01-06', person: 'nous' },
    { kind: 'task', title: 'Poubelles', date: '2099-01-05', person: 'camille' },
    { kind: 'task', title: 'Ranger' },
    { kind: 'shopping', title: 'Lait', quantity: '2', person: 'inconnu' },
  ])
  expect(rows[0].n).toBe(5)
  const events = await db.as(adult, 'select title, assignee_id, starts_on::text, start_time, end_time, reminder from events order by starts_on')
  expect(events.rows).toEqual([
    { title: 'Garage', assignee_id: await memberId(owner), starts_on: '2099-01-05', start_time: '09:00:00', end_time: '10:00:00', reminder: 'hour' },
    { title: 'Cinéma', assignee_id: null, starts_on: '2099-01-06', start_time: null, end_time: null, reminder: 'hour' },
  ])
  expect((await db.as(adult, 'select title, assignee_id from tasks order by title')).rows).toEqual([
    { title: 'Poubelles', assignee_id: await memberId(adult) }, { title: 'Ranger', assignee_id: null },
  ])
  expect((await db.as(adult, 'select label, quantity from shopping_items')).rows).toEqual([{ label: 'Lait', quantity: '2' }])
  expect((await db.as(outsider, 'select 1 from events')).rowCount).toBe(0)
})

test('tout ou rien : une erreur n’ajoute aucun élément', async () => {
  const before = await count()
  const milk = { kind: 'shopping', title: 'Lait' }
  await expect(add(owner, [milk, { kind: 'task', title: 'x', person: 'Dom' }])).rejects.toThrow(/Personne inconnue : Dom/)
  await expect(add(owner, [milk, { kind: 'event', title: 'Sans date' }])).rejects.toThrow()
  await expect(add(owner, [milk, { kind: 'meal', title: 'x' }])).rejects.toThrow(/Type inconnu/)
  await expect(add(owner, [])).rejects.toThrow(/Entre 1 et 40/)
  await expect(add(owner, Array(41).fill(milk))).rejects.toThrow(/Entre 1 et 40/)
  for (const user of [kiosk, nobody]) await expect(add(user, [milk])).rejects.toThrow(/Aucun foyer/)
  expect(await count()).toBe(before)
})

test('le jeton de Claude ne lit et ne change rien', async () => {
  for (const user of [owner, adult]) {
    for (const table of ['households', 'members', 'shopping_items', 'tasks', 'events', 'recipes', 'meals', 'school_holidays']) {
      expect((await withClaudeToken(user, `select * from ${table}`)).rowCount, table).toBe(0)
    }
    expect((await withClaudeToken(user, 'select id from invitations')).rowCount).toBe(0)
    for (const change of [`tasks set title = 'x'`, `events set title = 'x'`, `shopping_items set label = 'x'`, `members set display_name = 'x'`]) {
      expect((await withClaudeToken(user, `update ${change}`)).rowCount, change).toBe(0)
    }
    await expect(withClaudeToken(user, `insert into shopping_items (label) values ('x')`)).rejects.toThrow()
    await expect(withClaudeToken(user, `select create_invitation('x', 'adult')`)).rejects.toThrow()
    await expect(withClaudeToken(user, `select set_backup_key('age1x')`)).rejects.toThrow()
    await expect(withClaudeToken(user, `select restore_backup('{}')`)).rejects.toThrow()
    await expect(withClaudeToken(user, `select remove_member($1)`, [await memberId(adult)])).rejects.toThrow()
    expect((await withClaudeToken(user, 'select ai_spent() as s')).rows[0].s).toBeNull()
    expect((await withClaudeToken(user, 'select * from my_push_subscriptions()')).rowCount).toBe(0)
  }
  await expect(db.as(owner, `select add_from_claude($1, '[]')`, [owner])).rejects.toThrow(/permission denied/)
})
