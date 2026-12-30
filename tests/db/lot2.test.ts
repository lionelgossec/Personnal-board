import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createDatabase, type Database } from './database'

let db: Database
let owner: string, adult: string, kiosk: string, outsider: string, nobody: string

beforeAll(async () => {
  db = await createDatabase('test_lot2')
  ;({ owner, adult, kiosk, outsider, nobody } = await db.fourAccounts())
})
afterAll(() => db.close())

const insert = async (user: string, table: string, row: Record<string, unknown>) => {
  const keys = Object.keys(row)
  return (await db.as(user, `insert into ${table} (${keys}) values (${keys.map((_, i) => `$${i + 1}`)}) returning *`,
    Object.values(row))).rows[0]
}
const addEvent = (user: string, fields = {}) => insert(user, 'events', { title: 'Garage', starts_on: '2099-01-05', ...fields })
const addRecipe = (user: string, fields = {}) => insert(user, 'recipes', { name: 'Quiche', ingredients: '3 œufs', ...fields })
const setMeal = (user: string, day: string, label: string, recipe: string | null = null) =>
  db.as(user, `insert into meals (day, recipe_id, label) values ($1, $2, $3)
    on conflict (household_id, day) do update set day = excluded.day, recipe_id = excluded.recipe_id, label = excluded.label`,
  [day, recipe, label])
const memberId = async (user: string) =>
  (await db.pool.query('select id from members where user_id = $1', [user])).rows[0].id
const backup = async (from = db) => (await from.as(null, 'select export_backup() as b', [], 'service_role')).rows[0].b

describe('isolation et droits', () => {
  test('le foyer partage, l’extérieur ne voit ni ne touche rien', async () => {
    const event = await addEvent(owner), recipe = await addRecipe(owner)
    await setMeal(owner, '2099-01-05', 'Quiche', recipe.id)
    for (const table of ['events', 'recipes', 'meals']) {
      for (const user of [owner, adult, kiosk]) {
        expect((await db.as(user, `select * from ${table}`)).rowCount, table).toBeGreaterThan(0)
      }
      for (const user of [outsider, nobody]) {
        expect((await db.as(user, `select * from ${table}`)).rowCount, table).toBe(0)
      }
      await expect(db.as(null, `select * from ${table}`, [], 'anon')).rejects.toThrow(/permission denied/)
      await expect(db.as(owner, `delete from ${table}`)).rejects.toThrow(/permission denied/)
    }
    expect((await db.as(outsider, `update events set title = 'x' where id = $1`, [event.id])).rowCount).toBe(0)
    await expect(addEvent(nobody)).rejects.toThrow()
    await expect(addEvent(outsider, { assignee_id: await memberId(owner) })).rejects.toThrow(/foreign key/)
    await expect(setMeal(outsider, '2099-01-05', 'x', recipe.id)).rejects.toThrow(/foreign key/)
    await expect(db.as(owner, `insert into events (title, starts_on, household_id) select 'x', '2099-01-01', id from households`))
      .rejects.toThrow(/permission denied/)
  })

  test('chaque adulte modifie, met à la corbeille et restaure', async () => {
    const { id } = await addEvent(owner)
    await db.as(adult, 'update events set deleted_at = now() where id = $1', [id])
    expect((await db.as(kiosk, 'select 1 from events where id = $1', [id])).rowCount).toBe(0)
    expect((await db.as(owner, 'update events set deleted_at = null where id = $1', [id])).rowCount).toBe(1)
    await setMeal(owner, '2099-02-01', 'Soupe')
    await setMeal(adult, '2099-02-01', 'Restaurant')
    expect((await db.as(owner, `select label from meals where day = '2099-02-01'`)).rows).toEqual([{ label: 'Restaurant' }])
  })

  test('l’accès Foyer ajoute un rendez-vous, rien d’autre', async () => {
    const { id } = await addEvent(kiosk)
    expect((await db.as(kiosk, `update events set title = 'x' where id = $1`, [id])).rowCount).toBe(0)
    await expect(addRecipe(kiosk)).rejects.toThrow(/row-level security/)
    await expect(setMeal(kiosk, '2099-03-01', 'x')).rejects.toThrow(/row-level security/)
    await expect(setMeal(kiosk, '2099-02-01', 'x')).rejects.toThrow(/row-level security/)
  })

  test('les fonctions internes restent fermées', async () => {
    for (const call of ['claim_event_reminders()', `release_event_reminders('{}')`, `private.restore_backup_lot1('{}')`, 'private.due_event_reminders()']) {
      await expect(db.as(owner, `select ${call}`), call).rejects.toThrow(/permission denied/)
    }
    for (const user of [adult, kiosk, nobody]) {
      await expect(db.as(user, `select restore_backup('{}')`)).rejects.toThrow(/responsable/)
    }
  })

  test('une fin sans début est refusée', async () => {
    await expect(addEvent(owner, { end_time: '10:00' })).rejects.toThrow(/check/)
  })
})

describe('rappels de rendez-vous', () => {
  const claim = async () => (await db.as(null, 'select * from claim_event_reminders()', [], 'service_role')).rows
  // Échéance du rappel il y a une minute, rendez-vous saisi avant-hier.
  const place = async (id: string, shift: string, wholeDay = false) => db.pool.query(
    `update events set due_set_at = now() - interval '2 days', starts_on = x::date, start_time = case when $3 then null else x::time end
     from (select date_trunc('minute', now() at time zone 'Europe/Paris') - interval '1 minute' + $2::interval as x) d where id = $1`,
    [id, shift, wholeDay])

  test('une heure avant, à la bonne personne, une seule fois', async () => {
    for (const [user, name] of [[owner, 'a'], [adult, 'b'], [outsider, 'c']]) {
      await db.as(user, 'select save_push_subscription($1, $2, $3)', [`https://push.example/${name}`, 'p', 'a'])
    }
    const mine = await addEvent(owner, { reminder: 'hour', assignee_id: await memberId(adult) })
    const silent = await addEvent(owner, { title: 'Sans rappel' })
    const early = await addEvent(owner, { title: 'Plus tard', reminder: 'hour' })
    await place(mine.id, '1 hour')
    await place(silent.id, '1 hour')
    await place(early.id, '3 hours')
    const both = (await Promise.all([claim(), claim()])).flat()
    expect(both.map((r) => [r.title, r.endpoint.at(-1)])).toEqual([['Garage', 'b']])
    await db.as(null, 'select release_event_reminders($1)', [[mine.id]], 'service_role')
    expect(await claim()).toHaveLength(1)
    // Déplacé par quelqu'un : le rappel repart de zéro, sans sonner pour le passé.
    await db.as(owner, `update events set starts_on = starts_on - 1 where id = $1`, [mine.id])
    expect(await claim()).toEqual([])
  })

  test('la veille à 18 h et 8 h pour une journée entière', async () => {
    const at = async (fields: Record<string, unknown>) => {
      const { id } = await addEvent(owner, fields)
      // Même calcul que la base, vérifié à une date fixe grâce à une copie de l'expression.
      const sql = (await db.pool.query(`select prosrc from pg_proc where proname = 'due_event_reminders'`)).rows[0].prosrc
      const expression = sql.match(/select \((case[\s\S]*?end)\) at time zone/)[1]
      return (await db.pool.query(`select (${expression})::text as t from events e cross join lateral (select e.starts_on as day) o cross join lateral (select e.reminder as choice) c where id = $1`, [id])).rows[0].t
    }
    expect(await at({ reminder: 'eve', start_time: '09:00' })).toBe('2099-01-04 18:00:00')
    expect(await at({ reminder: 'hour' })).toBe('2099-01-05 08:00:00')
    expect(await at({ reminder: 'hour', start_time: '00:30' })).toBe('2099-01-04 23:30:00')
  })

  test('deux rappels : une heure avant part même si celui de la veille est déjà parti', async () => {
    await db.pool.query('delete from events')
    await expect(addEvent(owner, { reminder: 'eve+hour' })).rejects.toThrow(/check/)
    const { id } = await addEvent(owner, { title: 'Double', reminder: 'hour+eve', assignee_id: await memberId(owner) })
    await place(id, '1 hour')
    await db.pool.query(`update events set reminded_for = (starts_on - 1 + time '18:00') at time zone 'Europe/Paris' where id = $1`, [id])
    expect((await claim()).map((r) => r.title)).toEqual(['Double'])
    expect(await claim()).toEqual([])
    const saved = await backup()
    await db.as(owner, `update events set reminder = 'none' where id = $1`, [id])
    await db.as(owner, 'select restore_backup($1)', [saved])
    expect((await db.pool.query('select reminder from events where id = $1', [id])).rows).toEqual([{ reminder: 'hour+eve' }])
  })

  // À 18 h dans un fuseau choisi pour l'essai : la fenêtre est de 50 minutes, donc rien à vérifier en fin d'heure.
  test.skipIf(new Date().getUTCMinutes() > 48)('deux rappels : celui de la veille part à 18 h', async () => {
    await db.pool.query('delete from events')
    const shift = ((18 - new Date().getUTCHours() + 36) % 24) - 12
    await db.pool.query('update households set timezone = $1', [`Etc/GMT${shift > 0 ? '-' : '+'}${Math.abs(shift)}`])
    const { id } = await addEvent(owner, { title: 'Double', reminder: 'hour+eve', start_time: '09:00', assignee_id: await memberId(owner) })
    await db.pool.query(`update events e set due_set_at = now() - interval '2 days', starts_on = (now() at time zone h.timezone)::date + 1
      from households h where h.id = e.household_id and e.id = $1`, [id])
    expect((await claim()).map((r) => [r.title, r.is_today])).toEqual([['Double', false]])
    expect(await claim()).toEqual([])
    await db.pool.query(`update households set timezone = 'Europe/Paris'`)
  })
})

describe('corbeille et sauvegarde', () => {
  test('purge après 30 jours ; un repas garde le nom de la recette disparue', async () => {
    const recipe = await addRecipe(owner, { name: 'Gratin' })
    await setMeal(owner, '2099-04-01', 'Gratin', recipe.id)
    await db.pool.query(`update recipes set deleted_at = now() - interval '31 days' where id = $1`, [recipe.id])
    await db.pool.query('select private.purge_trash()')
    expect((await db.as(owner, `select recipe_id, label from meals where day = '2099-04-01'`)).rows)
      .toEqual([{ recipe_id: null, label: 'Gratin' }])
  })

  test('restauration complète, ici et dans un foyer tout neuf', async () => {
    await db.pool.query('delete from meals; delete from events; delete from recipes')
    const recipe = await addRecipe(owner)
    const event = await addEvent(owner, { assignee_id: await memberId(adult), start_time: '09:00', reminder: 'eve' })
    await setMeal(owner, '2099-01-05', 'Quiche', recipe.id)
    const saved = await backup()

    await db.pool.query(`delete from events; update recipes set name = 'Cassé'; update meals set label = 'Cassé', recipe_id = null`)
    const added = await addEvent(owner, { title: 'Ajout récent' })
    expect((await db.as(owner, 'select restore_backup($1) as r', [saved])).rows[0].r)
      .toMatchObject({ events: 1, recipes: 1, meals: 1 })
    expect((await db.pool.query('select id, title, deleted_at is not null as trashed from events order by title')).rows)
      .toEqual([{ id: added.id, title: 'Ajout récent', trashed: true }, { id: event.id, title: 'Garage', trashed: false }])
    expect((await db.pool.query('select m.label, r.name from meals m join recipes r on r.id = m.recipe_id')).rows)
      .toEqual([{ label: 'Quiche', name: 'Quiche' }])

    const fresh = await createDatabase('test_restore2')
    try {
      const people = await fresh.fourAccounts()
      await fresh.as(people.owner, 'select restore_backup($1)', [saved])
      expect((await fresh.as(people.owner, `select e.title, m.display_name from events e join members m on m.id = e.assignee_id where e.deleted_at is null`)).rows)
        .toEqual([{ title: 'Garage', display_name: 'Camille' }])
    } finally {
      await fresh.close()
    }
  })

  test('une sauvegarde du lot 1 laisse l’agenda et les repas intacts', async () => {
    const { events, recipes, meals, ...old } = await backup()
    await addEvent(owner, { title: 'Récent' })
    await db.as(owner, 'select restore_backup($1)', [old])
    expect((await db.pool.query(`select 1 from events where title = 'Récent' and deleted_at is null`)).rowCount).toBe(1)
    expect((await db.pool.query('select 1 from meals')).rowCount).toBe(meals.length)
  })

  test('une sauvegarde ne touche pas un autre foyer', async () => {
    const theirs = await addRecipe(outsider, { name: 'À eux' })
    await db.as(owner, 'select restore_backup($1)', [{
      version: 1, members: [], tasks: [], shopping_items: [], recipes: [{ ...theirs, name: 'Volé' }],
    }])
    expect((await db.pool.query('select name from recipes where id = $1', [theirs.id])).rows).toEqual([{ name: 'À eux' }])
  })
})

describe('plafond de l’assistant', () => {
  const reserve = async (amount: number) =>
    (await db.as(null, 'select reserve_ai($1) as ok', [amount], 'service_role')).rows[0].ok
  test('bloque à 5 $, même avec des demandes simultanées, et repart le mois suivant', async () => {
    const all = await Promise.all(Array.from({ length: 10 }, () => reserve(900_000)))
    expect(all.filter(Boolean)).toHaveLength(5)
    await db.as(null, 'select settle_ai($1, $2)', [900_000, 400_000], 'service_role')
    expect((await db.as(owner, 'select ai_spent() as s')).rows[0].s).toBe('4.00')
    expect(await reserve(1_000_001)).toBe(false)
    await db.pool.query(`update private.ai_usage set month = month - interval '1 month'`)
    expect(await reserve(900_000)).toBe(true)
  })
  test('le compteur est fermé aux personnes connectées', async () => {
    for (const call of ['reserve_ai(1)', 'settle_ai(1, 0)']) {
      await expect(db.as(owner, `select ${call}`)).rejects.toThrow(/permission denied/)
    }
    expect((await db.as(nobody, 'select ai_spent() as s')).rows).toEqual([{ s: null }])
  })
})
