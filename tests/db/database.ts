import { readdirSync, readFileSync } from 'node:fs'
import pg from 'pg'

const server = process.env.DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:5432/postgres'
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

export type Database = Awaited<ReturnType<typeof createDatabase>>

/** Base neuve avec le schéma complet. `as` exécute avec les droits d'une personne connectée. */
export async function createDatabase(name: string) {
  const root = new pg.Client(server)
  await root.connect()
  await root.query(`drop database if exists ${name} with (force)`)
  await root.query(`create database ${name}`)
  await root.end()

  const url = new URL(server)
  url.pathname = `/${name}`
  const pool = new pg.Pool({ connectionString: url.href })
  await pool.query(read('./stub.sql'))
  // Les fichiers « propres à Supabase » (tâches planifiées, temps réel) n'ont pas de sens ici.
  const folder = '../../supabase/migrations/'
  for (const file of readdirSync(new URL(folder, import.meta.url)).sort()) {
    const sql = read(folder + file)
    if (!sql.startsWith('-- Propre à Supabase')) await pool.query(sql)
  }

  async function as(user: string | { sub: string; client_id?: string } | null, sql: string, values: unknown[] = [], role = 'authenticated') {
    const client = await pool.connect()
    try {
      await client.query('begin')
      await client.query(`select set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify(typeof user === 'string' ? { sub: user } : user ?? {}),
      ])
      await client.query(`set local role ${role}`)
      const result = await client.query(sql, values)
      await client.query('commit')
      return result
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally {
      client.release()
    }
  }

  async function join(code: string) {
    const user = await pool.query('insert into auth.users default values returning id')
    const id: string = user.rows[0].id
    await as(null, 'select accept_invitation($1, $2)', [code, id], 'service_role')
    return id
  }

  /** Les quatre comptes du cadrage : deux adultes, l'accès Foyer et une personne extérieure. */
  async function fourAccounts() {
    const boot = await pool.query(`select private.bootstrap_household('Foyer', 'Alix') as code`)
    const owner = await join(boot.rows[0].code)
    const invite = async (person: string, role: string) =>
      join((await as(owner, 'select create_invitation($1, $2) as code', [person, role])).rows[0].code)
    const adult = await invite('Camille', 'adult')
    const kiosk = await invite('Foyer', 'kiosk')
    const other = await pool.query(`select private.bootstrap_household('Voisins', 'Dom') as code`)
    const outsider = await join(other.rows[0].code)
    const nobody = await pool.query('insert into auth.users default values returning id')
    return { owner, adult, kiosk, outsider, nobody: nobody.rows[0].id as string }
  }

  return { pool, as, join, fourAccounts, url: url.href, close: () => pool.end() }
}
