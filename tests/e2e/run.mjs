// Essai complet dans un vrai navigateur, contre la doublure locale (voir backend.mjs).
// Avant : npx vite build --mode e2e. Il faut Postgres et Playwright sur la machine.
import assert from 'node:assert/strict'
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { zipSync } from 'fflate'
import { preview } from 'vite'
import { createDatabase } from '../db/database.ts'
import { startBackend } from './backend.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const shots = '.tmp/'
mkdirSync(shots, { recursive: true })

// --- Faux GitHub (clés de signature) et faux service de notifications
const github = await generateKeyPair('RS256')
const received = []
let pushStatus = 201
const outside = createServer(async (req, res) => {
  if (req.url === '/jwks') return res.end(JSON.stringify({ keys: [{ ...(await exportJWK(github.publicKey)), kid: 'k', alg: 'RS256' }] }))
  const chunks = []
  for await (const c of req) chunks.push(c)
  received.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks) })
  res.statusCode = pushStatus
  res.end()
}).listen(5490)

const db = await createDatabase('e2e')
const backend = await startBackend(db, { port: 5400, functionPort: 5410, env: { BACKUP_JWKS_URL: 'http://127.0.0.1:5490/jwks' } })
const site = await preview({ preview: { port: 5480, strictPort: true }, logLevel: 'error' })
const browser = await chromium.launch()
const errors = []

async function device(name, viewport, touch = true) {
  const context = await browser.newContext({ viewport, hasTouch: touch, locale: 'fr-FR', timezoneId: 'Europe/Paris', deviceScaleFactor: 2, permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  page.on('pageerror', (e) => errors.push(`${name}: ${e}`))
  await page.goto('http://localhost:5480/')
  const button = (label) => page.getByRole('button', { name: label, exact: true })
  return {
    context, page, button,
    async join(code, email) {
      await button('J’ai un code d’invitation').click()
      await page.getByLabel('Code d’invitation').fill(code)
      await button('Continuer').click()
      await page.getByText('Bienvenue').waitFor()
      if (email) {
        await page.getByLabel('Adresse e-mail').fill(email)
        await page.getByLabel('Choisis un mot de passe').fill('un-mot-de-passe-long')
        await button('Créer mon compte').click()
      } else await button('Connecter cet appareil').click()
      await page.getByText('Tout est à jour').waitFor()
    },
    go: (path) => page.evaluate((p) => { location.hash = `#/${p}` }, path),
    wake: () => page.evaluate(() => window.dispatchEvent(new Event('online'))),
    shot: (file) => page.screenshot({ path: `${shots}${file}.png` }),
    async noOverflow() {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name} déborde`)
    },
  }
}
const step = async (name, action) => {
  await action()
  console.log('✓', name)
}
const fn = (name, body, headers = {}) =>
  fetch(`${backend.url}/functions/v1/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })

let failed = false
try {
  const phone = await device('téléphone', { width: 390, height: 844 })
  const second = await device('second téléphone', { width: 360, height: 700 })
  const tablet = await device('iPad', { width: 1180, height: 820 })
  let adultCode, kioskCode, secret

  await step('mauvais code refusé, puis création du foyer', async () => {
    await phone.shot('01-connexion')
    await phone.button('J’ai un code d’invitation').click()
    await phone.page.getByLabel('Code d’invitation').fill('AAAAA-AAAAA')
    await phone.button('Continuer').click()
    await phone.page.getByText('Ce code est inconnu').waitFor()
    await phone.button('J’ai déjà un compte').click()
    const { rows } = await db.pool.query(`select private.bootstrap_household('Foyer', 'Alix') as code`)
    await phone.join(rows[0].code, 'alix@example.com')
  })

  await step('mauvais mot de passe refusé', async () => {
    await second.page.getByLabel('Adresse e-mail').fill('alix@example.com')
    await second.page.getByLabel('Mot de passe').fill('faux')
    await second.button('Se connecter').click()
    await second.page.getByText('Adresse ou mot de passe incorrect').waitFor()
  })

  await step('invitations : un adulte et un iPad partagé', async () => {
    await phone.go('reglages')
    const invite = async (name, role) => {
      await phone.page.getByLabel('Inviter').fill(name)
      await phone.button(role).click()
      await phone.button('Créer un code').click()
      await phone.page.getByText(`Code pour ${name}`).waitFor()
      return phone.page.locator('p.code').innerText()
    }
    adultCode = await invite('Camille', 'Adulte')
    kioskCode = await invite('iPad du salon', 'iPad partagé')
    await phone.page.screenshot({ path: `${shots}02-reglages.png`, fullPage: true })
    await second.join(adultCode, 'camille@example.com')
    await tablet.join(kioskCode)
  })

  await step('courses : ajouter, préciser, cocher, copier, synchroniser', async () => {
    await phone.go('courses')
    for (const label of ['Pain', 'Beurre', 'Pommes', 'Café']) {
      await phone.page.getByLabel('Ajouter un article').fill(label)
      await phone.button('Ajouter').click()
      await phone.page.getByRole('button', { name: `Modifier ${label}` }).waitFor()
    }
    await phone.button('Modifier Beurre').click()
    await phone.page.getByLabel('Quantité').fill('250 g')
    await phone.button('Enregistrer').click()
    await phone.page.locator('.row', { hasText: 'Pain' }).click()
    await phone.page.locator('.row[aria-pressed=true]', { hasText: 'Pain' }).waitFor()
    await phone.button('Copier la liste').click()
    await phone.page.getByText('Liste copiée').waitFor()
    assert.equal(await phone.page.evaluate(() => navigator.clipboard.readText()), '- Café\n- Pommes\n- Beurre (250 g)')
    await second.go('courses')
    await second.wake()
    await second.page.locator('.row', { hasText: '250 g' }).waitFor()
    await phone.shot('03-courses')
  })

  await step('tâches : détails, attribution, répétition, annulation', async () => {
    await phone.go('taches')
    const add = async (title) => {
      await phone.page.getByLabel('Ajouter une tâche').fill(title)
      await phone.button('Ajouter').click()
      await phone.button('Date, personne…').click()
      await phone.page.getByRole('dialog').waitFor()
    }
    await add('Sortir les poubelles')
    await phone.page.getByRole('dialog').getByRole('button', { name: 'Camille' }).click()
    await phone.button('Mettre à aujourd’hui').click()
    await phone.page.getByLabel('Heure').fill('23:59')
    await phone.page.getByLabel('Répéter').selectOption('weekly')
    await phone.shot('04-tache-detail')
    await phone.button('Enregistrer').click()
    await add('Appeler le plombier')
    await phone.page.getByLabel('Important').check()
    await phone.page.getByLabel('Date').fill('2026-01-05')
    await phone.button('Enregistrer').click()
    await add('Emballer les cadeaux')
    await phone.button('Annuler').click()
    await phone.page.getByText('En retard').waitFor()
    await phone.shot('05-taches')

    const chore = phone.page.locator('.row', { hasText: 'Sortir les poubelles' })
    const before = await chore.innerText()
    assert.match(before, /Aujourd’hui à 23:59, chaque/)
    await chore.click()
    await phone.page.getByText('Prochaine fois').waitFor()
    assert.doesNotMatch(await chore.innerText(), /Aujourd’hui/)
    await phone.button('Annuler').click()
    await phone.page.getByText('Aujourd’hui à 23:59').waitFor()

    await phone.button('Camille').click()
    assert.equal(await phone.page.locator('.rows .row').count(), 1)
    await phone.button('Toutes').click()
  })

  await step('l’iPad coche et ajoute, sans bouton de modification', async () => {
    await tablet.wake()
    await tablet.page.getByText('Appeler le plombier').waitFor()
    await tablet.shot('06-ipad')
    assert.equal(await tablet.page.getByRole('button', { name: /^Modifier/ }).count(), 0)
    assert.equal(await tablet.button('Retirer les articles cochés').count(), 0)
    await tablet.page.getByLabel('Ajouter un article').fill('Lessive')
    await tablet.page.locator('form', { has: tablet.page.getByLabel('Ajouter un article') }).getByRole('button').click()
    await tablet.page.locator('.row', { hasText: 'Lessive' }).click()
    await tablet.page.locator('.row[aria-pressed=true]', { hasText: 'Lessive' }).waitFor()
    await tablet.go('reglages')
    await tablet.page.getByText('Cet appareil').waitFor()
    assert.equal(await tablet.page.getByText('Corbeille').count(), 0)
    assert.equal(await tablet.page.getByText('Inviter').count(), 0)
    await tablet.go('')
  })

  await step('corbeille : retirer puis restaurer', async () => {
    await second.wake()
    await second.button('Retirer les articles cochés').click()
    await second.page.getByText('à retrouver dans la corbeille').waitFor()
    await second.go('reglages')
    await second.button('Ouvrir la corbeille').click()
    await second.page.locator('li', { hasText: 'Pain' }).getByRole('button', { name: 'Restaurer' }).click()
    await second.page.locator('li', { hasText: 'Pain' }).waitFor({ state: 'detached' })
    await second.go('courses')
    await second.page.locator('.row', { hasText: 'Pain' }).waitFor()
  })

  await step('sans réseau : application fermée puis rouverte, liste lisible, rien de modifiable', async () => {
    await phone.page.evaluate(() => navigator.serviceWorker.ready.then((r) => r.active))
    await phone.go('courses')
    await phone.wake()
    await phone.page.locator('.row', { hasText: 'Pain' }).waitFor()
    await phone.context.setOffline(true)
    await phone.page.close()
    phone.page = await phone.context.newPage()
    await phone.page.goto('http://localhost:5480/#/courses')
    await phone.page.getByText('en lecture seule').waitFor()
    await phone.page.locator('.row', { hasText: 'Beurre' }).waitFor()
    assert.equal(await phone.page.locator('.row', { hasText: 'Beurre' }).isDisabled(), true)
    assert.equal(await phone.page.getByLabel('Ajouter un article').isDisabled(), true)
    await phone.page.screenshot({ path: `${shots}07-hors-reseau.png` })
    await phone.page.evaluate(() => { location.hash = '#/taches' })
    await phone.page.getByText('Les tâches reviendront avec le réseau').waitFor()
    await phone.context.setOffline(false)
    await phone.page.getByText('Appeler le plombier').waitFor()
    phone.button = (label) => phone.page.getByRole('button', { name: label, exact: true })
    phone.go = (path) => phone.page.evaluate((p) => { location.hash = `#/${p}` }, path)
  })

  await step('le serveur tombe pendant une modification : l’affichage revient en arrière', async () => {
    await phone.go('courses')
    await phone.page.route('**/rest/**', (r) => r.abort())
    await phone.page.locator('.row', { hasText: 'Beurre' }).click()
    await phone.page.getByText('rien n’a été enregistré').waitFor()
    assert.equal(await phone.page.locator('.row', { hasText: 'Beurre' }).getAttribute('aria-pressed'), 'false')
    await phone.page.unroute('**/rest/**')
    await phone.page.evaluate(() => window.dispatchEvent(new Event('online')))
    await phone.page.getByText('en lecture seule').waitFor({ state: 'detached' })
  })

  let file
  await step('sauvegarde : clé créée sur l’appareil, export chiffré réservé au dépôt privé', async () => {
    await phone.go('reglages')
    await phone.button('Créer la clé').click()
    secret = await phone.page.locator('.key').innerText()
    assert.match(secret, /^AGE-SECRET-KEY-1/)
    await phone.page.getByLabel('Une fois rangée').fill('FAUX00')
    await phone.button('C’est rangé').click()
    await phone.page.getByText('Ce ne sont pas les 6').waitFor()
    await phone.page.getByLabel('Une fois rangée').fill(secret.slice(-6))
    await phone.button('C’est rangé').click()
    await phone.page.getByText('La première sauvegarde aura lieu').waitFor()

    const identity = (claims) => new SignJWT({ repository: 'lionelgossec/mon-assistant-sauvegardes', ref: 'refs/heads/main', ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: 'k' }).setIssuer('https://token.actions.githubusercontent.com')
      .setAudience('mon-assistant-sauvegarde').setExpirationTime('5m').sign(github.privateKey)
    const call = async (action, claims = {}) => fn('backup', { action }, { Authorization: `Bearer ${await identity(claims)}` })
    assert.equal((await fn('backup', { action: 'export' })).status, 403)
    assert.equal((await call('export', { repository: 'inconnu/autre' })).status, 403)
    assert.equal((await call('export', { ref: 'refs/heads/autre' })).status, 403)
    const answer = await call('export')
    assert.equal(answer.status, 200)
    file = Buffer.from(await answer.arrayBuffer())
    assert.match(file.toString('latin1'), /^age-encryption.org\/v1/)
    assert.equal(file.includes('Beurre'), false)
    assert.equal((await call('confirm')).status, 200)
  })

  await step('restauration complète après une grosse bêtise', async () => {
    const state = async () => (await db.pool.query(`select 'c' k, label, done_at is null o from shopping_items where deleted_at is null
      union all select 't', title || due_on || coalesce(assignee_id::text, ''), done_at is null from tasks where deleted_at is null order by 1, 2`)).rows
    const before = await state()
    await db.pool.query(`delete from tasks; update shopping_items set label = 'Cassé'`)
    await phone.page.reload()
    await phone.page.getByText('Dernière sauvegarde').waitFor()
    await phone.button('Restaurer une sauvegarde').click()
    await phone.page.getByLabel('Fichier de sauvegarde').setInputFiles({ name: 's.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ 'sauvegarde.age': file })) })
    await phone.page.getByLabel('Clé de sauvegarde').fill(secret.slice(0, -1) + 'Q')
    await phone.button('Vérifier le fichier').click()
    await phone.page.locator('.toast').waitFor()
    await phone.page.getByLabel('Clé de sauvegarde').fill(secret)
    await phone.button('Vérifier le fichier').click()
    await phone.button('Restaurer cette sauvegarde').click()
    await phone.page.getByText('Sauvegarde restaurée').waitFor()
    assert.deepEqual(await state(), before)
    assert.ok(before.length > 5)
  })

  await step('notifications : message chiffré, lisible par le téléphone, envoyé une fois', async () => {
    const receiver = createECDH('prime256v1')
    receiver.generateKeys()
    const auth = randomBytes(16)
    await db.pool.query(`insert into push_subscriptions (member_id, endpoint, p256dh, auth)
      select id, 'http://127.0.0.1:5490/' || display_name, $1, $2 from members where role <> 'kiosk'`,
      [receiver.getPublicKey('base64url'), auth.toString('base64url')])
    await db.pool.query(`update tasks set due_set_at = now() - interval '1 day', due_on = x::date, due_time = x::time
      from (select date_trunc('minute', now() at time zone 'Europe/Paris') as x) d where title = 'Sortir les poubelles'`)
    const cron = (await db.pool.query(`select value from private.secrets where name = 'cron_secret'`)).rows[0].value
    assert.equal((await fn('push', { action: 'remind' }, { 'x-cron-secret': 'faux' })).status, 403)

    pushStatus = 500
    assert.deepEqual(await (await fn('push', { action: 'remind' }, { 'x-cron-secret': cron })).json(), { sent: 0, retry: 1 })
    pushStatus = 201
    received.length = 0
    assert.deepEqual(await (await fn('push', { action: 'remind' }, { 'x-cron-secret': cron })).json(), { sent: 1, retry: 0 })
    assert.deepEqual(await (await fn('push', { action: 'remind' }, { 'x-cron-secret': cron })).json(), { sent: 0 })
    assert.equal(received.length, 1)
    assert.equal(received[0].url, '/Camille')
    assert.match(received[0].headers.authorization, /^vapid t=/)

    // Déchiffrement comme le fait le téléphone (RFC 8291).
    const { body } = received[0]
    const salt = body.subarray(0, 16)
    const keyLength = body[20]
    const sender = body.subarray(21, 21 + keyLength)
    const info = Buffer.concat([Buffer.from('WebPush: info\0'), receiver.getPublicKey(), sender])
    const ikm = Buffer.from(hkdfSync('sha256', receiver.computeSecret(sender), auth, info, 32))
    const key = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16))
    const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12))
    const content = body.subarray(21 + keyLength)
    const decipher = createDecipheriv('aes-128-gcm', key, nonce)
    decipher.setAuthTag(content.subarray(-16))
    const plain = Buffer.concat([decipher.update(content.subarray(0, -16)), decipher.final()])
    assert.equal(JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString()).title, 'Sortir les poubelles')

    // Appareil disparu : son abonnement est oublié.
    pushStatus = 410
    await db.pool.query('update tasks set reminded_for = null')
    await fn('push', { action: 'remind' }, { 'x-cron-secret': cron })
    assert.equal((await db.pool.query(`select 1 from push_subscriptions s join members m on m.id = member_id where display_name = 'Camille'`)).rowCount, 0)
  })

  await step('un membre retiré perd l’accès et la copie locale', async () => {
    await phone.page.reload()
    const row = phone.page.locator('li', { hasText: 'Camille' })
    await row.getByRole('button', { name: 'Retirer' }).click()
    await row.getByRole('button', { name: 'Confirmer le retrait' }).click()
    await row.waitFor({ state: 'detached' })
    await second.wake()
    await second.page.getByText('Cet accès a été retiré').waitFor()
    assert.equal(await second.page.evaluate(() => localStorage.length), 0)
  })

  await step('accueil et mise en page', async () => {
    await phone.go('')
    await phone.page.getByText('Bonjour Alix').waitFor()
    await phone.page.screenshot({ path: `${shots}08-accueil.png` })
    for (const path of ['', 'courses', 'taches', 'reglages']) {
      await phone.go(path)
      await phone.page.waitForTimeout(100)
      assert.equal(await phone.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, path)
    }
    await tablet.noOverflow()
    const desk = await phone.context.newPage()
    await desk.setViewportSize({ width: 1280, height: 800 })
    await desk.goto('http://localhost:5480/')
    await desk.getByText('Bonjour Alix').waitFor()
    await desk.waitForTimeout(500)
    await desk.screenshot({ path: `${shots}09-ordinateur.png` })
  })
  assert.deepEqual(errors, [])
} catch (error) {
  failed = true
  console.error('✗', error)
  for (const [i, context] of browser.contexts().entries()) {
    for (const page of context.pages()) await page.screenshot({ path: `${shots}echec-${i}.png` }).catch(() => {})
  }
  if (errors.length) console.error(errors)
} finally {
  await browser.close()
  await site.close()
  backend.stop()
  outside.close()
  await db.close()
}
process.exit(failed ? 1 : 0)
