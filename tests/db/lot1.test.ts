import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { createDatabase, type Database } from './database'

let db: Database
let owner: string, adult: string, kiosk: string, outsider: string, nobody: string

beforeAll(async () => {
  db = await createDatabase('test_lot1')
  ;({ owner, adult, kiosk, outsider, nobody } = await db.fourAccounts())
})
afterAll(() => db.close())

const TABLES = ['households', 'members', 'shopping_items', 'tasks']
const addItem = async (user: string, label = 'Pain') =>
  (await db.as(user, 'insert into shopping_items (label) values ($1) returning id', [label])).rows[0].id
const addTask = async (user: string, fields: Record<string, unknown> = {}) => {
  const row = { title: 'Poubelles', ...fields }
  const keys = Object.keys(row)
  const result = await db.as(
    user,
    `insert into tasks (${keys}) values (${keys.map((_, i) => `$${i + 1}`)}) returning id`,
    Object.values(row),
  )
  return result.rows[0].id
}
const task = async (id: string) =>
  (await db.pool.query('select *, due_on::text, previous_due_on::text from tasks where id = $1', [id])).rows[0]
const memberId = async (user: string) =>
  (await db.pool.query('select id from members where user_id = $1', [user])).rows[0].id

describe('isolation entre comptes', () => {
  beforeAll(async () => {
    await addItem(owner)
    await addTask(owner)
  })

  test('les trois accès du foyer voient les données communes', async () => {
    for (const user of [owner, adult, kiosk]) {
      for (const table of TABLES) {
        expect((await db.as(user, `select * from ${table}`)).rowCount, table).toBeGreaterThan(0)
      }
    }
  })

  test("un autre foyer et un compte sans foyer ne voient rien d'ici", async () => {
    const home = (await db.as(owner, 'select id from households')).rows[0].id
    for (const user of [outsider, nobody]) {
      for (const table of TABLES) {
        const column = table === 'households' ? 'id' : 'household_id'
        const seen = await db.as(user, `select * from ${table} where ${column} = $1`, [home])
        expect(seen.rowCount, table).toBe(0)
      }
    }
    expect((await db.as(nobody, 'select * from shopping_items')).rowCount).toBe(0)
  })

  test('sans connexion, tout est refusé', async () => {
    for (const table of [...TABLES, 'invitations', 'push_subscriptions']) {
      await expect(db.as(null, `select * from ${table}`, [], 'anon'), table).rejects.toThrow(/permission denied/)
    }
  })

  test('une personne extérieure ne peut ni modifier, ni écrire dans ce foyer', async () => {
    const item = await addItem(owner)
    const mine = await addTask(owner)
    const set = `update shopping_items set label = 'x' where id = $1`
    expect((await db.as(outsider, set, [item])).rowCount).toBe(0)
    expect((await db.as(outsider, `update tasks set title = 'x' where id = $1`, [mine])).rowCount).toBe(0)
    const home = (await db.as(owner, 'select id from households')).rows[0].id
    await expect(
      db.as(outsider, `insert into shopping_items (label, household_id) values ('x', $1)`, [home]),
    ).rejects.toThrow(/permission denied/)
    await expect(addItem(nobody)).rejects.toThrow()
    // Attribuer une tâche à quelqu'un d'un autre foyer.
    await expect(addTask(outsider, { assignee_id: await memberId(owner) })).rejects.toThrow(/foreign key/)
  })

  test('les fonctions du serveur sont fermées aux personnes connectées', async () => {
    for (const call of [
      'export_backup()', 'claim_due_reminders()', 'get_vapid_keys()', `check_cron_secret('x')`,
      `peek_invitation('x')`, `accept_invitation('x', gen_random_uuid())`, 'confirm_backup()',
      `init_vapid_keys('a', 'b')`, `release_reminders('{}')`, `drop_push_subscriptions('{}')`,
    ]) {
      await expect(db.as(owner, `select ${call}`), call).rejects.toThrow(/permission denied/)
      await expect(db.as(null, `select ${call}`, [], 'anon'), call).rejects.toThrow(/permission denied/)
    }
    await expect(db.as(owner, 'select * from private.secrets')).rejects.toThrow(/permission denied/)
    await expect(db.as(owner, `select private.bootstrap_household('a', 'b')`)).rejects.toThrow(/permission denied/)
  })
})

describe('droits dans le foyer', () => {
  test('chaque adulte modifie, met à la corbeille et restaure ce que l’autre a créé', async () => {
    const id = await addItem(owner)
    await db.as(adult, `update shopping_items set label = 'Beurre', deleted_at = now() where id = $1`, [id])
    const trash = await db.as(owner, 'select label from shopping_items where id = $1 and deleted_at is not null', [id])
    expect(trash.rows).toEqual([{ label: 'Beurre' }])
    await db.as(owner, 'update shopping_items set deleted_at = null where id = $1', [id])
    expect((await db.as(kiosk, 'select 1 from shopping_items where id = $1', [id])).rowCount).toBe(1)
  })

  test('personne ne supprime définitivement', async () => {
    for (const user of [owner, adult, kiosk]) {
      await expect(db.as(user, 'delete from shopping_items')).rejects.toThrow(/permission denied/)
      await expect(db.as(user, 'delete from tasks')).rejects.toThrow(/permission denied/)
    }
  })

  test('l’accès Foyer coche et ajoute, sans modifier, supprimer ni voir la corbeille', async () => {
    const id = await addItem(kiosk)
    await db.as(kiosk, 'update shopping_items set done_at = now() where id = $1', [id])
    await db.as(kiosk, 'update shopping_items set done_at = null where id = $1', [id])
    await expect(db.as(kiosk, `update shopping_items set label = 'x' where id = $1`, [id])).rejects.toThrow(/Foyer/)
    await expect(db.as(kiosk, 'update shopping_items set deleted_at = now() where id = $1', [id])).rejects.toThrow()

    const chore = await addTask(kiosk)
    await db.as(kiosk, 'update tasks set done_at = now() where id = $1', [chore])
    for (const change of [`title = 'x'`, `due_on = '2027-01-01'`, `priority = 'high'`, 'deleted_at = now()']) {
      await expect(db.as(kiosk, `update tasks set ${change} where id = $1`, [chore]), change).rejects.toThrow()
    }

    await db.as(owner, 'update shopping_items set deleted_at = now() where id = $1', [id])
    expect((await db.as(kiosk, 'select 1 from shopping_items where id = $1', [id])).rowCount).toBe(0)
  })

  test('seul le responsable invite, retire et gère la sauvegarde', async () => {
    const key = `age1${'q'.repeat(58)}`
    for (const user of [adult, kiosk, nobody]) {
      await expect(db.as(user, `select create_invitation('X', 'adult')`)).rejects.toThrow(/responsable/)
      await expect(db.as(user, 'select remove_member(gen_random_uuid())')).rejects.toThrow(/responsable/)
      await expect(db.as(user, 'select set_backup_key($1)', [key])).rejects.toThrow(/responsable/)
      await expect(db.as(user, `select restore_backup('{}')`)).rejects.toThrow(/responsable/)
      expect((await db.as(user, 'select id from invitations')).rowCount).toBe(0)
    }
    await expect(db.as(owner, `select create_invitation('X', 'owner')`)).rejects.toThrow(/Rôle/)
    await expect(db.as(owner, 'select remove_member($1)', [await memberId(owner)])).rejects.toThrow(/retiré/)
    await expect(db.as(owner, 'select remove_member($1)', [await memberId(outsider)])).rejects.toThrow(/retiré/)
  })

  test('chacun change son prénom, jamais son rôle', async () => {
    const rename = `update members set display_name = 'Z' where id = $1`
    expect((await db.as(adult, rename, [await memberId(adult)])).rowCount).toBe(1)
    expect((await db.as(adult, rename, [await memberId(owner)])).rowCount).toBe(0)
    expect((await db.as(kiosk, rename, [await memberId(kiosk)])).rowCount).toBe(0)
    expect((await db.as(owner, `update members set display_name = 'Camille' where id = $1`, [await memberId(adult)])).rowCount).toBe(1)
    await expect(db.as(adult, `update members set role = 'owner'`)).rejects.toThrow(/permission denied/)
  })
})

describe('invitations', () => {
  const invite = async () =>
    (await db.as(owner, `select create_invitation('Lou', 'adult') as code`)).rows[0].code as string

  test('un code sert une seule fois, même recopié en minuscules et sans tiret', async () => {
    const code = await invite()
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/)
    const joined = await db.join(code.toLowerCase().replace('-', ' '))
    expect((await db.as(joined, 'select display_name, role from members where user_id = $1', [joined])).rows)
      .toEqual([{ display_name: 'Lou', role: 'adult' }])
    await expect(db.join(code)).rejects.toThrow(/invalide/)
    await db.as(owner, 'select remove_member($1)', [await memberId(joined)])
    expect((await db.as(joined, 'select * from shopping_items')).rowCount).toBe(0)
  })

  test('un code expiré ou annulé est refusé, et le code en clair n’est jamais stocké', async () => {
    const expired = await invite()
    await db.pool.query(`update invitations set expires_at = now() - interval '1 second' where used_at is null`)
    await expect(db.join(expired)).rejects.toThrow(/expirée/)
    const cancelled = await invite()
    await db.as(owner, 'delete from invitations where used_at is null')
    await expect(db.join(cancelled)).rejects.toThrow(/invalide/)
    await expect(db.as(owner, 'select code_hash from invitations')).rejects.toThrow(/permission denied/)
  })

  test('retirer un membre rend ses tâches à « Nous deux »', async () => {
    const joined = await db.join(await invite())
    const id = await addTask(owner, { assignee_id: await memberId(joined) })
    await db.as(owner, 'select remove_member($1)', [await memberId(joined)])
    expect(await task(id)).toMatchObject({ assignee_id: null, title: 'Poubelles' })
  })
})

describe('tâches répétées', () => {
  test.each([
    ['daily', '2026-12-22', 22, '2026-12-22', '2026-12-23'],
    ['weekly', '2026-12-22', 22, '2026-12-22', '2026-12-29'],
    ['weekly', '2026-12-22', 22, '2026-12-20', '2026-12-29'], // faite en avance
    ['weekly', '2026-12-01', 1, '2026-12-23', '2026-12-29'], // en retard : même jour de semaine
    ['daily', '2026-12-01', 1, '2026-12-23', '2026-12-24'],
    ['monthly', '2027-01-31', 31, '2027-01-31', '2027-02-28'],
    ['monthly', '2027-02-28', 31, '2027-02-28', '2027-03-31'],
    ['monthly', '2026-09-15', 15, '2026-12-23', '2027-01-15'],
    ['yearly', '2028-02-29', 29, '2028-02-29', '2029-02-28'],
    ['yearly', '2026-06-01', 1, '2026-12-23', '2027-06-01'],
  ])('%s depuis le %s (jour %i), cochée le %s : %s', async (repeat, due, day, today, next) => {
    const result = await db.pool.query('select private.next_due($1, $2, $3::smallint, $4)::text as d', [due, repeat, day, today])
    expect(result.rows[0].d).toBe(next)
  })

  test('cocher avance la date, annuler la rétablit, y compris depuis l’iPad', async () => {
    for (const user of [adult, kiosk]) {
      const id = await addTask(owner, { due_on: '2099-01-05', repeat: 'weekly' })
      await db.as(user, 'update tasks set done_at = now() where id = $1', [id])
      expect(await task(id)).toMatchObject({ due_on: '2099-01-12', previous_due_on: '2099-01-05', done_at: null })
      await db.as(user, 'update tasks set last_done_at = null where id = $1', [id])
      expect(await task(id)).toMatchObject({ due_on: '2099-01-05', previous_due_on: null, last_done_at: null })
    }
  })

  test('une répétition ou une heure sans date est refusée', async () => {
    await expect(addTask(owner, { repeat: 'daily' })).rejects.toThrow(/check/)
    await expect(addTask(owner, { due_time: '10:00' })).rejects.toThrow(/check/)
  })
})

describe('rappels', () => {
  const claim = async () => (await db.as(null, 'select * from claim_due_reminders()', [], 'service_role')).rows
  const dueNow = async (assignee: string | null, title: string) => {
    const id = await addTask(owner, { title, assignee_id: assignee, due_on: '2099-01-01' })
    // Échéance il y a une minute, saisie hier.
    await db.pool.query(
      `update tasks set due_on = x::date, due_time = x::time, due_set_at = now() - interval '1 day'
       from (select date_trunc('minute', now() at time zone 'Europe/Paris') - interval '1 minute' as x) d where id = $1`, [id])
    return id
  }
  beforeEach(async () => {
    await db.pool.query('delete from tasks; delete from push_subscriptions')
    for (const [user, name] of [[owner, 'a'], [adult, 'b'], [outsider, 'c']]) {
      await db.as(user, 'select save_push_subscription($1, $2, $3)', [`https://push.example/${name}`, 'p', 'a'])
    }
  })

  test('la bonne personne est prévenue, une seule fois', async () => {
    await dueNow(await memberId(adult), 'Pour Camille')
    await dueNow(null, 'Pour nous deux')
    const rows = await claim()
    expect(rows.map((r) => [r.title, r.endpoint.at(-1)]).sort()).toEqual([
      ['Pour Camille', 'b'], ['Pour nous deux', 'a'], ['Pour nous deux', 'b'],
    ])
    expect(await claim()).toEqual([])
    await db.as(null, 'select release_reminders($1)', [[rows[0].task_id]], 'service_role')
    expect((await claim()).length).toBeGreaterThan(0)
  })

  test('deux passages simultanés n’envoient rien en double', async () => {
    await dueNow(await memberId(owner), 'Une fois')
    const both = await Promise.all([claim(), claim()])
    expect(both.flat()).toHaveLength(1)
  })

  test('rien pour une tâche faite, supprimée ou saisie après son échéance', async () => {
    const done = await dueNow(null, 'Faite')
    const deleted = await dueNow(null, 'Supprimée')
    const late = await dueNow(null, 'Saisie trop tard')
    await db.pool.query('update tasks set done_at = now() where id = $1', [done])
    await db.pool.query('update tasks set deleted_at = now() where id = $1', [deleted])
    await db.pool.query('update tasks set due_set_at = now() where id = $1', [late])
    expect(await claim()).toEqual([])
  })

  test('l’iPad ne s’abonne pas et chacun ne voit que ses appareils', async () => {
    await expect(db.as(kiosk, `select save_push_subscription('https://x', 'p', 'a')`)).rejects.toThrow(/adultes/)
    await expect(db.as(owner, `select save_push_subscription('http://x', 'p', 'a')`)).rejects.toThrow(/invalide/)
    expect((await db.as(owner, 'select endpoint from my_push_subscriptions()')).rows)
      .toEqual([{ endpoint: 'https://push.example/a' }])
    await expect(db.as(owner, 'select * from push_subscriptions')).rejects.toThrow(/permission denied/)
  })
})

describe('corbeille et sauvegarde', () => {
  test('la purge efface après 30 jours, pas avant', async () => {
    const old = await addItem(owner), recent = await addItem(owner)
    await db.pool.query(`update shopping_items set deleted_at = now() - interval '31 days' where id = $1`, [old])
    await db.pool.query(`update shopping_items set deleted_at = now() - interval '29 days' where id = $1`, [recent])
    await db.pool.query('select private.purge_trash()')
    const left = await db.pool.query('select id from shopping_items where id = any($1)', [[old, recent]])
    expect(left.rows).toEqual([{ id: recent }])
  })

  test('restaurer remet l’état sauvegardé et met les ajouts récents à la corbeille', async () => {
    await db.pool.query('delete from tasks; delete from shopping_items')
    const kept = await addItem(owner, 'Pain')
    const lost = await addTask(owner, { assignee_id: await memberId(adult), due_on: '2099-01-31', repeat: 'monthly' })
    const backup = (await db.as(null, 'select export_backup() as b', [], 'service_role')).rows[0].b
    expect(JSON.stringify(backup)).not.toMatch(/user_id|endpoint|cron_secret/)

    await db.as(adult, `update shopping_items set label = 'Erreur' where id = $1`, [kept])
    await db.pool.query('delete from tasks where id = $1', [lost])
    const added = await addItem(owner, 'Ajout récent')

    const result = await db.as(owner, 'select restore_backup($1) as r', [backup])
    expect(result.rows[0].r).toMatchObject({ shopping_items: 1, tasks: 1 })
    const items = await db.pool.query('select id, label, deleted_at is not null as trashed from shopping_items order by label')
    expect(items.rows).toEqual([
      { id: added, label: 'Ajout récent', trashed: true }, { id: kept, label: 'Pain', trashed: false },
    ])
    expect(await task(lost)).toMatchObject({ assignee_id: await memberId(adult), due_on: '2099-01-31', repeat_day: 31 })
  })

  test('restaurer dans un foyer tout neuf retrouve les personnes par leur prénom', async () => {
    const backup = (await db.as(null, 'select export_backup() as b', [], 'service_role')).rows[0].b
    const fresh = await createDatabase('test_restore')
    try {
      const people = await fresh.fourAccounts()
      await fresh.as(people.owner, 'select restore_backup($1)', [backup])
      const rows = await fresh.as(people.owner,
        `select t.title, m.display_name from tasks t left join members m on m.id = t.assignee_id where t.deleted_at is null`)
      expect(rows.rows).toContainEqual({ title: 'Poubelles', display_name: 'Camille' })
    } finally {
      await fresh.close()
    }
  })

  test('une sauvegarde ne peut pas toucher un autre foyer, un mauvais fichier est refusé', async () => {
    const foreign = await addItem(outsider, 'À eux')
    const backup = { version: 1, members: [], tasks: [], shopping_items: [{ id: foreign, label: 'Volé', quantity: '', created_at: new Date() }] }
    await db.as(owner, 'select restore_backup($1)', [backup])
    expect((await db.as(outsider, 'select label from shopping_items where id = $1', [foreign])).rows).toEqual([{ label: 'À eux' }])
    await expect(db.as(owner, `select restore_backup('{"a": 1}')`)).rejects.toThrow(/sauvegarde/)
  })
})
