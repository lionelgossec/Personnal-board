import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createDatabase, type Database } from './database'

let db: Database
let owner: string, adult: string, kiosk: string, outsider: string
let alix: string, camille: string, noa: string, lou: string, foyer: string, dom: string

const idOf = async (user: string) => (await db.pool.query('select id from members where user_id = $1', [user])).rows[0].id as string
const person = async (name: string) => (await db.as(owner, 'select add_person($1) as id', [name])).rows[0].id as string

beforeAll(async () => {
  db = await createDatabase('test_plusieurs')
  ;({ owner, adult, kiosk, outsider } = await db.fourAccounts())
  ;[alix, camille, foyer, dom] = await Promise.all([owner, adult, kiosk, outsider].map(idOf))
  noa = await person('Noa')
  lou = await person('Lou')
  await db.pool.query(`insert into push_subscriptions (member_id, endpoint, p256dh, auth)
    select id, 'https://push.example/' || id, 'x', 'x' from members where role <> 'kiosk'`)
})
afterAll(() => db.close())

type Kind = readonly [table: string, columns: string, more: string]
const kinds: Kind[] = [
  ['tasks', '(title, assignee_id, also_ids)', ''],
  ['events', '(title, assignee_id, also_ids, starts_on)', `, '2099-01-05'`],
  ['home_items', '(title, assignee_id, also_ids, category)', `, 'upkeep'`],
]
const add = async (kind: Kind, first: string | null, also: string[], title = 'Essai', user = owner) => {
  const [table, columns, more] = kind
  await db.as(user, `insert into ${table} ${columns} values ($1, $2, $3${more})`, [title, first, also])
  return (await db.pool.query(`select id from ${table} order by created_at desc limit 1`)).rows[0].id as string
}
const people = async (table: string, id: string) => {
  const { assignee_id, also_ids } = (await db.pool.query(`select assignee_id, also_ids from ${table} where id = $1`, [id])).rows[0]
  return [assignee_id, ...also_ids]
}

describe.each(kinds)('%s', (...kind) => {
  const [table] = kind
  test('garde plusieurs personnes du foyer, une fois chacune, dans l’ordre', async () => {
    const id = await add(kind, camille, [lou, noa, lou, camille])
    expect(await people(table, id)).toEqual([camille, lou, noa])
    // Une version de l'application d'avant ne connaît que la première personne.
    await db.as(owner, `update ${table} set assignee_id = $2 where id = $1`, [id, noa])
    expect(await people(table, id)).toEqual([noa, lou])
    await db.as(owner, `update ${table} set assignee_id = null where id = $1`, [id])
    expect(await people(table, id)).toEqual([null])
  })

  test('refuse en silence l’accès Foyer et une personne d’un autre foyer', async () => {
    expect(await people(table, await add(kind, alix, [dom, foyer, noa]))).toEqual([alix, noa])
  })

  test('sauvegarde puis restauration', async () => {
    const both = await add(kind, alix, [lou, noa]), one = await add(kind, camille, [])
    const backup = (await db.as(null, 'select export_backup() as b', [], 'service_role')).rows[0].b
    await db.as(owner, `update ${table} set also_ids = '{}' where id = $1`, [both])
    await db.as(owner, `update ${table} set also_ids = $2 where id = $1`, [one, [noa]])
    await db.as(owner, 'select restore_backup($1)', [backup])
    expect(await people(table, both)).toEqual([alix, lou, noa])
    expect(await people(table, one)).toEqual([camille])
    // Sauvegarde d'avant cette nouveauté ; puis personnes retrouvées par leur prénom.
    const old = structuredClone(backup)
    for (const row of old[table]) delete row.also_ids
    await db.as(owner, 'select restore_backup($1)', [old])
    expect(await people(table, both)).toEqual([alix])
    const renumbered = JSON.parse(JSON.stringify(backup).replaceAll(noa, '00000000-0000-4000-8000-000000000001'))
    await db.as(owner, 'select restore_backup($1)', [renumbered])
    expect(await people(table, both)).toEqual([alix, lou, noa])
  })

  test('une personne qui part laisse les autres', async () => {
    const eden = await person(`Eden ${table}`)
    const first = await add(kind, eden, [noa, lou]), second = await add(kind, alix, [eden, noa]), alone = await add(kind, eden, [])
    await db.as(owner, 'select remove_member($1)', [eden])
    expect(await people(table, first)).toEqual([noa, lou])
    expect(await people(table, second)).toEqual([alix, noa])
    expect(await people(table, alone)).toEqual([null])
  })
})

test('l’accès Foyer coche une tâche partagée sans pouvoir changer les personnes', async () => {
  const id = await add(kinds[0], alix, [noa])
  await db.as(kiosk, 'update tasks set done_at = now() where id = $1', [id])
  await expect(db.as(kiosk, `update tasks set also_ids = '{}' where id = $1`, [id])).rejects.toThrow(/Foyer/)
  expect(await people('tasks', id)).toEqual([alix, noa])
})

test('rappels : les adultes choisis, sinon tous, avec les prénoms sans compte', async () => {
  await db.pool.query('delete from tasks; delete from events; delete from home_items')
  const names = new Map([[alix, 'Alix'], [camille, 'Camille']])
  const cases: [string, string | null, string[]][] = [
    ['A', alix, [camille]], ['B', alix, [noa]], ['C', noa, [lou]], ['Sac de Noa', noa, [lou]], ['E', null, []],
  ]
  const expected = [
    ['A', 'Alix'], ['A', 'Camille'], ['B (Noa)', 'Alix'], ['C (Noa, Lou)', 'Alix'], ['C (Noa, Lou)', 'Camille'],
    ['E', 'Alix'], ['E', 'Camille'], ['Sac de Noa (Lou)', 'Alix'], ['Sac de Noa (Lou)', 'Camille'],
  ]
  for (const [title, first, also] of cases) {
    await add(kinds[0], first, also, title)
    await add(kinds[1], first, also, title)
  }
  await db.pool.query(`update tasks set due_set_at = now() - interval '1 day', due_on = x::date, due_time = x::time
    from (select date_trunc('minute', now() at time zone 'Europe/Paris') as x) d`)
  await db.pool.query(`update events set due_set_at = now() - interval '1 day', reminder = 'hour', starts_on = x::date, start_time = x::time
    from (select date_trunc('minute', now() at time zone 'Europe/Paris') + interval '1 hour' as x) d`)
  for (const kind of ['due', 'event']) {
    const { rows } = await db.as(null, `select title, member_id from claim_${kind}_reminders()`, [], 'service_role')
    expect(rows.map((r) => [r.title, names.get(r.member_id)]).sort()).toEqual(expected)
  }
})
