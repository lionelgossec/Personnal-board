// Doublure locale de Supabase pour les essais : vraie base Postgres avec les vraies règles
// d'accès, vraies fonctions serveur (Deno), et le minimum d'API REST et de connexion.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import pg from 'pg'

// Comme l'API de Supabase, une date reste un texte.
pg.types.setTypeParser(pg.types.builtins.DATE, (text) => text)

const SECRET = 'service-local'
const quote = (name) => `"${name.replace(/"/g, '')}"`
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
export const token = (id, claims = {}) => `${b64({ alg: 'none' })}.${b64({ ...claims, sub: id, exp: Math.floor(Date.now() / 1000) + 3600 })}.x`
const claimsOf = (jwt) => {
  try {
    return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url'))
  } catch {
    return {}
  }
}

const operators = { eq: '=', gt: '>', lt: '<' }
function condition(column, expression, values) {
  if (expression.startsWith('not.')) return `not (${condition(column, expression.slice(4), values)})`
  const [, operator, value] = expression.match(/^(\w+)\.(.*)$/s)
  if (operator === 'is') return `${quote(column)} is null`
  if (operator === 'in') {
    values.push(value.slice(1, -1).split(','))
    return `${quote(column)}::text = any($${values.length})`
  }
  values.push(value)
  return `${quote(column)} ${operators[operator]} $${values.length}`
}

export async function startBackend(db, { port, functionPort, env = {} }) {
  const account = (user) => ({
    id: user.id, email: user.email, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '',
  })
  const session = (user) => ({
    access_token: token(user.id), token_type: 'bearer', expires_in: 3600, refresh_token: user.id, user: account(user),
  })

  // Serveur de connexion pour Claude : la demande en cours, puis l'accord donné.
  const oauth = { redirect: 'https://claude.ai/api/mcp/auth_callback', grants: [], answers: [] }
  const claude = { id: 'client-claude', name: 'Claude', uri: '', logo_uri: '' }

  async function auth(path, url, body, method, user) {
    if (path === 'user' && method === 'GET') {
      const found = (await db.pool.query('select * from auth.users where id = $1', [user])).rows[0]
      return found ? [200, account(found)] : [401, { error_code: 'bad_jwt', msg: 'invalid' }]
    }
    if (path === 'user/oauth/grants') {
      if (method === 'DELETE') oauth.grants = []
      return [200, oauth.grants]
    }
    if (path.endsWith('/consent')) {
      oauth.answers.push(body.action)
      if (body.action === 'approve') oauth.grants = [{ client: claude, scopes: [], granted_at: new Date().toISOString() }]
      return [200, { redirect_url: `${oauth.redirect}?code=essai` }]
    }
    if (path.startsWith('oauth/authorizations/')) {
      return [200, { authorization_id: path.split('/').pop(), redirect_uri: oauth.redirect, client: claude, user: { id: user, email: '' }, scope: '' }]
    }
    if (path === 'token') {
      const [sql, values] = url.searchParams.get('grant_type') === 'password'
        ? ['select * from auth.users where email = $1 and password = $2', [body.email, body.password]]
        : ['select * from auth.users where id = $1', [body.refresh_token]]
      const user = (await db.pool.query(sql, values)).rows[0]
      return user ? [200, session(user)] : [400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' }]
    }
    if (path === 'admin/users') {
      if (!/^\S+@\S+\.\S+$/.test(body.email)) return [400, { error_code: 'validation_failed', msg: 'invalid' }]
      const added = await db.pool.query(
        'insert into auth.users (email, password) values ($1, $2) on conflict do nothing returning *',
        [body.email, body.password],
      )
      return added.rowCount ? [200, account(added.rows[0])] : [422, { error_code: 'email_exists', msg: 'exists' }]
    }
    if (method === 'DELETE') await db.pool.query('delete from auth.users where id = $1', [path.split('/').pop()])
    return [200, {}]
  }

  async function rpc(name, body, user, role) {
    const args = Object.keys(body ?? {})
    const isObject = (v) => (Array.isArray(v) ? v.some(isObject) : v !== null && typeof v === 'object')
    const values = args.map((a) => (isObject(body[a]) ? JSON.stringify(body[a]) : body[a]))
    const call = `${quote(name)}(${args.map((a, i) => `${quote(a)} => $${i + 1}`)})`
    const result = await db.as(user, `select * from ${call}`, values, role)
    const scalar = result.fields.length === 1 && result.fields[0].name === name
    return [200, scalar ? result.rows[0]?.[name] || null : result.rows]
  }

  async function rest(path, url, body, method, user, role, prefer = '') {
    if (path.startsWith('rpc/')) return rpc(path.slice(4), body, user, role)
    const values = []
    const where = []
    let order = ''
    let limit = ''
    const table = `public.${quote(path)}`
    // « name:title » : PostgREST renomme la colonne.
    const columns = url.searchParams.get('select')?.replace(/(\w+):(\w+)/g, '$2 as $1')
    const rows = method === 'POST' || method === 'PATCH' ? [body].flat() : [{}]
    const names = Object.keys(rows[0])
    const cells = rows.map((row) => names.map((k) => `$${values.push(row[k])}`))
    const set = names.map((k, i) => [quote(k), cells[0][i]])
    const conflict = url.searchParams.get('on_conflict')
    const merge = !conflict ? '' : prefer.includes('ignore-duplicates') ? ` on conflict (${conflict}) do nothing`
      : ` on conflict (${conflict}) do update set ${names.map((k) => `${quote(k)} = excluded.${quote(k)}`)}`
    for (const [key, value] of url.searchParams) {
      if (['select', 'columns', 'on_conflict'].includes(key)) continue
      if (key === 'limit') { limit = ` limit ${Number(value)}`; continue }
      if (key === 'order') {
        order = ` order by ${value.split(',').map((o) => o.split('.').slice(0, 2).join(' ')).join(',')}`
      } else if (key === 'or') {
        const parts = value.slice(1, -1).split(',').map((c) => c.match(/^(\w+)\.(.*)$/s))
        where.push(`(${parts.map((p) => condition(p[1], p[2], values)).join(' or ')})`)
      } else where.push(condition(key, value, values))
    }
    const filter = where.length ? ` where ${where.join(' and ')}` : ''
    const returning = columns ? ` returning ${columns}` : ''
    const sql = {
      GET: `select ${columns ?? '*'} from ${table}${filter}${order}${limit}`,
      POST: `insert into ${table} (${set.map((p) => p[0])}) values ${cells.map((c) => `(${c})`)}${merge}${returning}`,
      PATCH: `update ${table} set ${set.map((p) => p.join(' = '))}${filter}${returning}`,
      DELETE: `delete from ${table}${filter}`,
    }[method]
    if (method !== 'GET' && !returning) {
      await db.as(user, sql, values, role)
      return [204, null]
    }
    // Comme PostgREST, le JSON est fabriqué par Postgres : les dates restent des textes.
    const result = await db.as(user, `with x as (${sql}) select coalesce(json_agg(x), '[]') as rows from x`, values, role)
    return [200, result.rows[0].rows]
  }

  const functions = Object.fromEntries(['invitation', 'push', 'backup', 'assistant', 'claude'].map((name, i) => [name, functionPort + i]))
  const children = Object.entries(functions).map(([name, p]) =>
    spawn('node_modules/.bin/deno', ['run', '-A', '--no-lock', `supabase/functions/${name}/index.ts`], {
      stdio: ['ignore', 'ignore', process.env.VERBOSE ? 'inherit' : 'ignore'],
      env: {
        ...process.env, ...env,
        DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${p}`,
        SUPABASE_URL: `http://127.0.0.1:${port}`,
        SUPABASE_SERVICE_ROLE_KEY: SECRET,
      },
    }))

  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*, authorization',
    'Access-Control-Allow-Methods': '*',
  }
  const server = createServer(async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { ...cors, 'Content-Type': 'application/json' })
      res.end(status === 204 ? undefined : JSON.stringify(body))
    }
    if (req.method === 'OPTIONS') return reply(204)
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks)
    const url = new URL(req.url, 'http://x')
    const [, api, , ...parts] = url.pathname.split('/')
    const path = parts.join('/')
    try {
      if (api === 'functions') {
        const headers = {}
        for (const h of ['authorization', 'apikey', 'accept', 'content-type', 'mcp-protocol-version', 'x-cron-secret']) {
          if (req.headers[h]) headers[h] = req.headers[h]
        }
        const answer = await fetch(`http://127.0.0.1:${functions[parts[0]]}/${path}`, { method: req.method, headers, body: raw.length ? raw : undefined })
        const challenge = answer.headers.get('www-authenticate')
        res.writeHead(answer.status, { ...cors, 'Content-Type': answer.headers.get('content-type') ?? '', ...(challenge && { 'WWW-Authenticate': challenge }) })
        return res.end(Buffer.from(await answer.arrayBuffer()))
      }
      const body = raw.length ? JSON.parse(raw) : null
      const bearer = (req.headers.authorization ?? '').replace('Bearer ', '')
      const claims = claimsOf(bearer)
      const user = claims.sub ?? null
      if (api === 'auth') return reply(...(await auth(path, url, body, req.method, user)))
      if (api !== 'rest') return reply(404, { message: 'absent de la doublure' })
      const role = bearer === SECRET ? 'service_role' : user ? 'authenticated' : 'anon'
      return reply(...(await rest(path, url, body, req.method, user && { sub: user, client_id: claims.client_id }, role, req.headers.prefer)))
    } catch (error) {
      if (process.env.VERBOSE) console.error(req.method, req.url, error.message)
      reply(error.code === '42501' ? 403 : 400, { message: error.message, code: error.code })
    }
  })
  await new Promise((ready) => server.listen(port, ready))
  await Promise.all(Object.values(functions).map(async (p) => {
    for (let i = 0; i < 200; i++) {
      if (await fetch(`http://127.0.0.1:${p}`, { method: 'OPTIONS' }).then(() => true, () => false)) return
      await new Promise((r) => setTimeout(r, 200))
    }
    throw new Error(`La fonction du port ${p} ne démarre pas`)
  }))
  return {
    oauth,
    url: `http://127.0.0.1:${port}`,
    stop() {
      children.forEach((child) => child.kill())
      server.closeAllConnections()
      server.close()
    },
  }
}
