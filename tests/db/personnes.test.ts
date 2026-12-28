import { afterAll, beforeAll, expect, test } from 'vitest'
import { createDatabase, type Database } from './database'

let db: Database
let owner: string, adult: string, kiosk: string, outsider: string, nobody: string

beforeAll(async () => {
  db = await createDatabase('test_personnes')
  ;({ owner, adult, kiosk, outsider, nobody } = await db.fourAccounts())
  await db.pool.query(`insert into push_subscriptions (member_id, endpoint, p256dh, auth)
    select id, 'https://push.example/' || id, 'x', 'x' from members where role <> 'kiosk'`)
})
afterAll(() => db.close())

const add = async (user: string | { sub: string; client_id: string }, name: string) =>
  (await db.as(user, 'select add_person($1) as id', [name])).rows[0].id as string
const claimed = async (kind: 'due' | 'event') => {
  const names = new Map((await db.pool.query('select id, display_name from members')).rows.map((m) => [m.id, m.display_name]))
  const { rows } = await db.as(null, `select title, member_id from claim_${kind}_reminders()`, [], 'service_role')
  return rows.map((r) => ({ title: r.title, to: names.get(r.member_id) })).sort((a, b) => a.to.localeCompare(b.to))
}

test('seul le responsable ajoute une personne, visible dans son seul foyer', async () => {
  const id = await add(owner, ' Noa ')
  expect((await db.as(adult, 'select display_name, role, user_id from members where id = $1', [id])).rows)
    .toEqual([{ display_name: 'Noa', role: 'person', user_id: null }])
  expect((await db.as(outsider, 'select 1 from members where id = $1', [id])).rowCount).toBe(0)
  for (const user of [adult, kiosk, nobody, { sub: owner, client_id: 'claude' }]) {
    await expect(add(user, 'Lou')).rejects.toThrow(/responsable/)
  }
  await expect(add(owner, 'noa')).rejects.toThrow(/déjà/)
  await expect(add(owner, 'camille')).rejects.toThrow(/déjà/)
  await expect(add(owner, '  ')).rejects.toThrow(/check/)
})

test('une personne sans compte ne donne aucun accès à un inconnu', async () => {
  for (const user of [nobody, null]) {
    for (const table of ['members', 'events', 'tasks']) {
      expect((await db.as(user && { sub: user }, `select 1 from ${table}`)).rowCount).toBe(0)
    }
  }
})

test('Claude lui attribue un rendez-vous ; le rappel va aux adultes avec son prénom', async () => {
  await db.as(null, 'select add_from_claude($1, $2)', [owner, JSON.stringify([
    { kind: 'event', title: 'Dentiste', date: '2099-01-05', time: '09:00', person: 'noa' },
    { kind: 'task', title: 'Cahier de Noa', date: '2099-01-05', person: 'Noa' },
  ])], 'service_role')
  await db.pool.query(`update events set due_set_at = now() - interval '1 day', starts_on = x::date, start_time = x::time
    from (select date_trunc('minute', now() at time zone 'Europe/Paris') + interval '1 hour' as x) d`)
  await db.pool.query(`update tasks set due_set_at = now() - interval '1 day', due_on = x::date, due_time = x::time
    from (select date_trunc('minute', now() at time zone 'Europe/Paris') as x) d`)
  expect(await claimed('event')).toEqual([{ title: 'Dentiste (Noa)', to: 'Alix' }, { title: 'Dentiste (Noa)', to: 'Camille' }])
  expect(await claimed('due')).toEqual([{ title: 'Cahier de Noa', to: 'Alix' }, { title: 'Cahier de Noa', to: 'Camille' }])
  // Rappel d'un adulte : à lui seul, comme avant.
  await db.pool.query(`update events set reminded_for = null, assignee_id = (select id from members where user_id = $1)`, [adult])
  expect(await claimed('event')).toEqual([{ title: 'Dentiste', to: 'Camille' }])
})

test('invitée plus tard, elle garde ce qui lui est attribué', async () => {
  const id = await add(owner, 'Sacha')
  await db.as(owner, `insert into tasks (title, assignee_id) values ('Vélo', $1)`, [id])
  const code = (await db.as(owner, `select create_invitation('sacha', 'adult') as code`)).rows[0].code
  const user = await db.join(code)
  expect((await db.as(user, 'select id, role from members where user_id = $1', [user])).rows).toEqual([{ id, role: 'adult' }])
  expect((await db.as(user, `select 1 from tasks where assignee_id = $1`, [id])).rowCount).toBe(1)
})

test('retirer une personne garde ses rendez-vous, sans attribution', async () => {
  const id = await add(owner, 'Eden')
  await db.as(owner, `insert into events (title, assignee_id, starts_on) values ('Judo', $1, '2099-02-01')`, [id])
  await expect(db.as(adult, 'select remove_member($1)', [id])).rejects.toThrow(/responsable/)
  await db.as(owner, 'select remove_member($1)', [id])
  expect((await db.as(owner, `select assignee_id, deleted_at from events where title = 'Judo'`)).rows).toEqual([{ assignee_id: null, deleted_at: null }])
})
