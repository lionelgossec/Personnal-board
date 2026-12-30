import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { createDatabase, type Database } from './database'

let db: Database
let owner: string, adult: string, kiosk: string, outsider: string, nobody: string

beforeAll(async () => {
  db = await createDatabase('test_travail')
  ;({ owner, adult, kiosk, outsider, nobody } = await db.fourAccounts())
  await db.pool.query(`insert into push_subscriptions (member_id, endpoint, p256dh, auth)
    select id, 'https://push.example/' || id, 'x', 'x' from members where role <> 'kiosk'`)
})
beforeEach(() => db.pool.query('delete from work_items'))
afterAll(() => db.close())

const add = async (fields: Record<string, unknown>) => {
  const row: Record<string, unknown> = { title: 'Rapport', ...fields }
  const names = Object.keys(row)
  return (await db.as(owner, `insert into work_items (${names}) values (${names.map((_, i) => `$${i + 1}`)}) returning id`, Object.values(row))).rows[0].id as string
}
const claude = (user: string, items: unknown[]) =>
  db.as(null, 'select add_from_claude($1, $2)', [user, JSON.stringify(items)], 'service_role')
const memberId = async (user: string) => (await db.pool.query('select id from members where user_id = $1', [user])).rows[0].id

test('privé : personne d’autre ne voit, ne change ni n’ajoute rien, même dans le foyer', async () => {
  const id = await add({ kind: 'document', due_on: '2099-01-08' })
  expect((await db.as(owner, 'select 1 from work_items')).rowCount).toBe(1)
  const mine = await memberId(owner)
  for (const user of [adult, kiosk, outsider, nobody, { sub: owner, client_id: 'claude' }]) {
    expect((await db.as(user, 'select 1 from work_items')).rowCount).toBe(0)
    expect((await db.as(user, `update work_items set title = 'x' where id = $1`, [id])).rowCount).toBe(0)
    await expect(db.as(user, `insert into work_items (member_id, kind, title) values ($1, 'task', 'x')`, [mine])).rejects.toThrow(/permission denied/)
  }
  for (const user of [adult, kiosk, nobody, { sub: owner, client_id: 'claude' }]) {
    await expect(db.as(user, `insert into work_items (kind, title) values ('task', 'x')`)).rejects.toThrow()
  }
  await expect(db.as(null, 'select 1 from work_items', [], 'anon')).rejects.toThrow(/permission denied/)
  for (const call of ['claim_work_reminders()', `release_work_reminders('{}')`]) {
    await expect(db.as(owner, `select ${call}`)).rejects.toThrow(/permission denied/)
  }
  // Une autre personne responsable, ailleurs, a son propre espace.
  await db.as(outsider, `insert into work_items (kind, title) values ('task', 'Ailleurs')`)
  expect((await db.as(owner, 'select title from work_items')).rows).toEqual([{ title: 'Rapport' }])
})

test('chaque type demande sa date et son heure', async () => {
  await add({ kind: 'task' })
  await add({ kind: 'meeting', due_on: '2099-01-08' })
  await expect(add({ kind: 'document' })).rejects.toThrow(/check/)
  await expect(add({ kind: 'reminder', due_on: '2099-01-08' })).rejects.toThrow(/check/)
  await expect(add({ kind: 'focus', due_on: '2099-01-08' })).rejects.toThrow(/check/)
  await expect(add({ kind: 'document', due_on: '2099-01-08', alert_days: [2] })).rejects.toThrow(/check/)
})

test('alertes : chaque moment une seule fois, à la seule personne concernée', async () => {
  // Le fuseau du foyer place « 8 h » ou « 18 h » dans l'heure en cours.
  const at = (hour: number) => {
    const shift = ((hour - new Date().getUTCHours() + 36) % 24) - 12
    return db.pool.query('update households set timezone = $1', [`Etc/GMT${shift > 0 ? '-' : '+'}${Math.abs(shift)}`])
  }
  const claimed = async () => (await db.as(null, 'select title, member_id, days_left from claim_work_reminders() order by title', [], 'service_role')).rows
  const local = `(now() at time zone (select timezone from households where id = (select household_id from members where id = member_id)))`
  /** Prévu dans `days` jours, à l'heure locale décalée de `offset`. */
  const plan = async (fields: Record<string, unknown>, days: number, offset: string | null = null) => {
    const id = await add({ due_on: '2099-01-01', ...(offset !== null && { start_time: '12:00' }), ...fields })
    await db.pool.query(`update work_items set due_set_at = now() - interval '1 day', due_on = ${local}::date + $2::int,
      start_time = case when $3::text is null then start_time else (${local} + $3::interval)::time end where id = $1`, [id, days, offset])
    return id
  }
  const mine = await memberId(owner)
  const minutes = new Date().getUTCMinutes()
  // La fenêtre est de 50 minutes : passé ce délai dans l'heure, « 8 h » est déjà trop loin.
  if (minutes < 49) {
    await at(8)
    const report = await plan({ kind: 'document', title: 'A', alert_days: [3, 0] }, 3)
    await plan({ kind: 'document', title: 'pas ce jour', alert_days: [3, 0] }, 1)
    await plan({ kind: 'answer', title: 'B' }, 0)
    await plan({ kind: 'task', title: 'C' }, 0)
    const done = await plan({ kind: 'task', title: 'faite' }, 0)
    await db.pool.query('update work_items set done_at = now() where id = $1', [done])
    expect(await claimed()).toEqual([
      { title: 'A', member_id: mine, days_left: 3 }, { title: 'B', member_id: mine, days_left: 0 }, { title: 'C', member_id: mine, days_left: 0 },
    ])
    expect(await claimed()).toEqual([])
    await db.as(null, 'select release_work_reminders($1)', [[report]], 'service_role')
    expect((await claimed()).map((r) => r.title)).toEqual(['A'])
    await db.pool.query('delete from work_items')
    await at(18)
    await plan({ kind: 'meeting', title: 'veille', alert: 'eve', start_time: '09:00' }, 1)
    expect((await claimed()).map((r) => r.title)).toEqual(['veille'])
  }
  await db.pool.query('delete from work_items')
  await at(12)
  await plan({ kind: 'meeting', title: 'quart d’heure', alert: 'quarter' }, 0, '10 minutes')
  await plan({ kind: 'meeting', title: 'une heure', alert: 'hour' }, 0, '40 minutes')
  await plan({ kind: 'meeting', title: 'plus tard', alert: 'quarter' }, 0, '40 minutes')
  await plan({ kind: 'meeting', title: 'sans alerte', alert: 'none' }, 0, '10 minutes')
  await plan({ kind: 'reminder', title: 'rappel' }, 0, '-2 minutes')
  await plan({ kind: 'focus', title: 'concentration' }, 0, '-2 minutes')
  expect((await claimed()).map((r) => r.title).sort()).toEqual(['concentration', 'quart d’heure', 'rappel', 'une heure'])
  // Une heure puis 15 minutes avant : chacune une fois, sans que la première reparte après la seconde.
  await db.pool.query('delete from work_items')
  const twice = await plan({ kind: 'meeting', title: 'double', alert: 'quarter+hour' }, 0, '58 minutes')
  expect((await claimed()).map((r) => r.title)).toEqual(['double'])
  expect(await claimed()).toEqual([])
  await db.pool.query(`update work_items set start_time = (${local} + interval '14 minutes')::time,
    reminded_for = (due_on + (${local} + interval '14 minutes')::time - interval '1 hour') at time zone (select timezone from households where id = (select household_id from members where id = member_id)) where id = $1`, [twice])
  expect((await claimed()).map((r) => r.title)).toEqual(['double'])
  expect(await claimed()).toEqual([])
  // Envoi raté : seule la plus récente repart.
  await db.as(null, 'select release_work_reminders($1)', [[twice]], 'service_role')
  expect((await claimed()).map((r) => r.title)).toEqual(['double'])
  expect(await claimed()).toEqual([])
  // Saisi après l'heure de l'alerte : rien ne part.
  const late = await plan({ kind: 'reminder', title: 'trop tard' }, 0, '-2 minutes')
  await db.as(owner, `update work_items set alert_days = '{0}' where id = $1`, [late])
  expect(await claimed()).toEqual([])
  await db.pool.query(`update households set timezone = 'Europe/Paris'`)
})

test('Claude ajoute au travail du responsable seulement', async () => {
  await claude(owner, [
    { kind: 'work', type: 'document', title: ' Bilan ', date: '2099-01-08', alert_days: [7, 0] },
    { kind: 'work', type: 'focus', title: 'Écrire', date: '2099-01-07', time: '09:00', minutes: 45 },
    { kind: 'work', type: 'answer', title: 'Client', date: '2099-01-09', waiting: false },
    { kind: 'work', type: 'task', title: 'Trier' },
  ])
  expect((await db.as(owner, 'select kind, title, due_on::text, start_time, minutes, alert_days, waiting from work_items order by title collate "C"')).rows).toEqual([
    { kind: 'document', title: 'Bilan', due_on: '2099-01-08', start_time: null, minutes: 90, alert_days: [7, 0], waiting: true },
    { kind: 'answer', title: 'Client', due_on: '2099-01-09', start_time: null, minutes: 90, alert_days: [3, 1, 0], waiting: false },
    { kind: 'task', title: 'Trier', due_on: null, start_time: null, minutes: 90, alert_days: [3, 1, 0], waiting: true },
    { kind: 'focus', title: 'Écrire', due_on: '2099-01-07', start_time: '09:00:00', minutes: 45, alert_days: [3, 1, 0], waiting: true },
  ].sort((a, b) => (a.title < b.title ? -1 : 1)))
  await expect(claude(adult, [{ kind: 'work', type: 'task', title: 'x' }])).rejects.toThrow(/réservé/)
})

test('sauvegarde : tout revient, liens compris ; une ancienne sauvegarde n’y touche pas ; corbeille vidée à 30 jours', async () => {
  const report = await add({ kind: 'document', due_on: '2099-01-08' })
  await add({ kind: 'focus', title: 'Écrire', due_on: '2099-01-07', start_time: '09:00', target_id: report })
  const saved = (await db.as(null, 'select export_backup() as b', [], 'service_role')).rows[0].b
  const read = async () => (await db.as(owner, `select id, title, due_on::text, start_time, target_id, alert_days from work_items where deleted_at is null order by title`)).rows
  const before = await read()
  expect(before).toHaveLength(2)
  await db.pool.query('delete from work_items')
  await expect(db.as(adult, 'select restore_backup($1)', [saved])).rejects.toThrow(/responsable/)
  await db.as(owner, 'select restore_backup($1)', [saved])
  expect(await read()).toEqual(before)
  const later = await add({ kind: 'task', title: 'Ajoutée après' })
  await db.as(owner, 'select restore_backup($1)', [saved])
  expect(await read()).toEqual(before)
  delete saved.work_items
  await db.as(owner, 'update work_items set deleted_at = null where id = $1', [later])
  await db.as(owner, 'select restore_backup($1)', [saved])
  expect(await read()).toHaveLength(3)
  await db.pool.query(`update work_items set deleted_at = now() - interval '31 days' where id = $1`, [report])
  await db.pool.query('select private.purge_trash()')
  expect((await read()).find((r) => r.title === 'Écrire')!.target_id).toBe(null)
})

test('le réveil régulier du serveur part aussi pour une alerte de travail seule', async () => {
  // Remplace l'envoi réseau de Supabase par un simple compteur.
  await db.pool.query(`create publication supabase_realtime; create schema net; create table net.calls (url text);
    create function net.http_post(url text, headers jsonb, body jsonb) returns bigint language sql as
    $$ insert into net.calls values (url) returning 1::bigint $$`)
  await db.pool.query(await readFile('supabase/migrations/20261228160100_travail_supabase.sql', 'utf8'))
  const calls = async () => {
    await db.pool.query('select private.call_reminders()')
    return (await db.pool.query('select 1 from net.calls')).rowCount
  }
  expect(await calls()).toBe(0)
  const id = await add({ kind: 'reminder', due_on: '2099-01-01', start_time: '12:00' })
  await db.pool.query(`update work_items w set due_set_at = now() - interval '1 day', due_on = l.t::date, start_time = l.t::time
    from (select (now() - interval '2 minutes') at time zone 'Europe/Paris' as t) l where w.id = $1`, [id])
  expect(await calls()).toBe(1)
})
