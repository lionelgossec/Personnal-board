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
import { startBackend, token } from './backend.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const shots = '.tmp/'
mkdirSync(shots, { recursive: true })

// --- Faux GitHub (clés de signature) et faux service de notifications
const github = await generateKeyPair('RS256')
const received = []
let pushStatus = 201
// Faux OpenAI : note ce qui lui est envoyé et répond ce que l'essai a préparé.
const openai = { calls: [], said: '', items: [], work: undefined, recipes: null, refuse: '' }
const outside = createServer(async (req, res) => {
  if (req.url === '/jwks') return res.end(JSON.stringify({ keys: [{ ...(await exportJWK(github.publicKey)), kid: 'k', alg: 'RS256' }] }))
  const chunks = []
  for await (const c of req) chunks.push(c)
  if (req.url.startsWith('/openai/')) {
    const body = Buffer.concat(chunks)
    openai.calls.push({ url: req.url, key: req.headers.authorization, body })
    res.setHeader('Content-Type', 'application/json')
    if (openai.refuse && req.url.endsWith(openai.refuse)) {
      res.statusCode = 403
      return res.end(JSON.stringify({ error: { code: 'model_not_found', message: 'Project does not have access to model' } }))
    }
    return res.end(JSON.stringify(req.url.endsWith('transcriptions')
      ? { text: openai.said, usage: { type: 'duration', seconds: 4 } }
      : {
        output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(openai.recipes ? { recipes: openai.recipes } : { items: openai.items, work: openai.work }) }] }],
        usage: { input_tokens: 500, output_tokens: 100 },
      }))
  }
  received.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks) })
  res.statusCode = pushStatus
  res.end()
}).listen(5490)

const db = await createDatabase('e2e')
const backend = await startBackend(db, { port: 5400, functionPort: 5410, env: {
  BACKUP_JWKS_URL: 'http://127.0.0.1:5490/jwks', OPENAI_BASE_URL: 'http://127.0.0.1:5490/openai', OPENAI_API_KEY: 'cle-essai',
} })
const site = await preview({ preview: { port: 5480, strictPort: true }, logLevel: 'error' })
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
const errors = []

// Faux Open-Meteo : pluie dans trois heures ; `weather.down` simule une panne.
const weather = { down: false, asked: [] }
async function answerWeather(route) {
  const url = new URL(route.request().url())
  weather.asked.push({ url, page: route.request().frame().page() })
  if (weather.down) return route.abort()
  if (url.hostname.startsWith('geocoding')) {
    return route.fulfill({ json: url.searchParams.get('name').startsWith('Val') ? { results: [
      { id: 1, name: 'Valbourg', latitude: 44.12345, longitude: 2.98765, admin1: 'Région', admin2: 'Département', country: 'France' },
    ] } : {} })
  }
  const start = new Date(`${day(0)}T00:00Z`).getTime()
  const now = Number(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit' }).format(new Date()).slice(0, 2))
  const offset = (Date.parse(`${new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Paris' }).replace(' ', 'T')}Z`) - Date.now()) / 1000
  const hours = Array.from({ length: 168 }, (_, i) => i)
  const days = Array.from({ length: 7 }, (_, i) => i)
  return route.fulfill({ json: {
    utc_offset_seconds: Math.round(offset / 3600) * 3600,
    current: { temperature_2m: 8.4, apparent_temperature: 5.6, weather_code: 2, wind_speed_10m: 15.2, is_day: 1 },
    hourly: {
      time: hours.map((h) => new Date(start + h * 3_600_000).toISOString().slice(0, 16)), temperature_2m: hours.map((h) => 8 + (h % 5)),
      precipitation_probability: hours.map((h) => (h === now + 3 ? 80 : 0)), precipitation: hours.map((h) => (h === now + 3 ? 2.4 : 0)), weather_code: hours.map((h) => (h === now + 3 ? 61 : 2)), is_day: hours.map(() => 1),
    },
    daily: { time: days.map((d) => new Date(start + d * 86_400_000).toISOString().slice(0, 10)), weather_code: [61, 3, 45, 73, 95, 0, 2], temperature_2m_min: days.map((d) => d - 2), temperature_2m_max: days.map((d) => d + 9), precipitation_probability_max: [80, 30, 0, 60, 90, 0, null], precipitation_sum: [2.4, 0, 0, 5.2, 23.6, 0, null] },
  } })
}

async function device(name, viewport, touch = true) {
  const context = await browser.newContext({ viewport, hasTouch: touch, locale: 'fr-FR', timezoneId: 'Europe/Paris', deviceScaleFactor: 2, permissions: ['clipboard-read', 'clipboard-write', 'microphone'] })
  await context.route(/open-meteo\.com/, answerWeather)
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  page.on('pageerror', (e) => errors.push(`${name}: ${e}`))
  await page.goto('http://localhost:5480/')
  // « Annuler » existe dans les panneaux et dans les messages : l'essai dit toujours lequel.
  const button = (label) => page.getByRole('button', { name: label, exact: true })
  return {
    context, page, button,
    undo: () => page.locator('.toast').getByRole('button', { name: 'Annuler' }).click(),
    cancel: () => page.locator('.sheet .quiet', { hasText: /^Annuler$/ }).last().click(),
    tick: (title) => page.getByRole('button', { name: `Fait : ${title}`, exact: true }),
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
      await page.locator('.shell').waitFor()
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
// Dates comme le téléphone les voit : jour J + n à Paris.
const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(Date.now() + n * 86_400_000))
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
      await phone.page.getByLabel('Ajouter quelqu’un').fill(name)
      await phone.button(role).click()
      await phone.button('Créer un code').click()
      await phone.page.getByText(`Code pour ${name}`).waitFor()
      return phone.page.locator('p.code:not(.address)').innerText()
    }
    adultCode = await invite('Camille', 'Adulte')
    kioskCode = await invite('iPad du salon', 'iPad partagé')
    await phone.page.screenshot({ path: `${shots}02-reglages.png`, fullPage: true })
    await phone.page.getByLabel('Ajouter quelqu’un').fill('Noa')
    await phone.button('Sans compte').click()
    await phone.page.screenshot({ path: `${shots}02-sans-compte.png`, fullPage: true })
    await phone.button('Ajouter').click()
    await phone.page.locator('li', { hasText: 'Noa' }).getByText('Sans compte').waitFor()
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
    assert.equal(await phone.page.evaluate(() => navigator.clipboard.readText()), '- Pommes\n- Beurre (250 g)\n- Café')
    await second.go('courses')
    await second.wake()
    await second.page.locator('.row', { hasText: '250 g' }).waitFor()
    // Un doublon n'est pas ajouté : il est montré là où il se trouve déjà.
    await phone.page.getByLabel('Ajouter un article').fill('beurre')
    await phone.button('Ajouter').click()
    await phone.page.getByText('Beurre : déjà dans la liste').waitFor()
    assert.equal(await phone.page.locator('.row', { hasText: /beurre/i }).count(), 1)
    assert.deepEqual(await phone.page.locator('.aisles h3').allInnerTexts(), ['Fruits et légumes', 'Frais', 'Épicerie', 'Cochés'])
    await phone.shot('03-courses')
  })

  await step('tâches : détails, attribution, répétition, annulation', async () => {
    await phone.go('taches')
    const add = async (title) => {
      await phone.page.getByLabel('Ajouter une tâche').fill(title)
      await phone.button('Ajouter').click()
      await phone.button('Plus…').click()
      await phone.page.getByRole('dialog').waitFor()
    }
    await add('Sortir les poubelles')
    // Pour Camille seule : on retire la personne choisie d'avance.
    await phone.page.getByRole('dialog').getByRole('button', { name: 'Alix' }).click()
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
    // Les choix courants se font sans ouvrir la fiche.
    await phone.page.getByLabel('Ajouter une tâche').fill('Emballer les cadeaux')
    await phone.button('Ajouter').click()
    const fresh = phone.page.getByRole('group', { name: 'Compléter la tâche' })
    await fresh.getByRole('button', { name: 'Demain' }).click()
    // Sans rien préciser, l'ajout est pour soi ; « Nous deux » reste à un appui.
    assert.equal(await fresh.getByRole('button', { name: 'Alix' }).getAttribute('aria-pressed'), 'true')
    await fresh.getByRole('button', { name: 'Nous deux' }).click()
    await phone.page.locator('.row', { hasText: /Emballer/, hasNotText: 'Alix' }).waitFor()
    await fresh.getByRole('button', { name: 'Alix' }).click()
    await phone.page.locator('.row', { hasText: /Emballer[\s\S]*Demain[\s\S]*Alix/ }).waitFor()
    await phone.shot('04-tache-ajoutee')
    await phone.button('Terminé').click()
    await phone.page.getByText('En retard depuis').waitFor()
    await phone.shot('05-taches')

    // Toucher à côté ne perd pas ce qui est écrit ; une erreur se lit par-dessus le panneau.
    await phone.page.locator('.row', { hasText: 'Emballer' }).click()
    await phone.page.getByLabel('Notes').fill('Papier au grenier')
    await phone.page.mouse.click(195, 8)
    await phone.page.getByText('Rien n’est encore enregistré').waitFor()
    await phone.shot('05-quitter')
    await phone.button('Continuer').click()
    assert.equal(await phone.page.getByLabel('Notes').inputValue(), 'Papier au grenier')
    await phone.button('Enregistrer').click()
    await phone.page.getByText('Tâche modifiée').waitFor()

    const chore = phone.page.locator('.row', { hasText: 'Sortir les poubelles' })
    const before = await chore.innerText()
    assert.match(before, /Aujourd’hui à 23:59, chaque/)
    await phone.tick('Sortir les poubelles').click()
    await phone.page.getByText('Prochaine fois').waitFor()
    // La nouvelle date arrive à la relecture, juste après le message.
    await phone.page.locator('.row', { hasText: 'Sortir les poubelles', hasNotText: 'Aujourd’hui' }).waitFor()
    await phone.undo()
    await phone.page.getByText('Aujourd’hui à 23:59').waitFor()

    // Le filtre reste choisi d'une visite à l'autre.
    await phone.button('Camille').click()
    assert.equal(await phone.page.locator('.rows .row').count(), 1)
    await phone.go('')
    await phone.page.getByText('Bonjour Alix').waitFor()
    await phone.go('taches')
    assert.equal(await phone.button('Camille').getAttribute('aria-pressed'), 'true')
    await phone.button('Toutes').click()
  })

  await step('une tâche et un rendez-vous se partagent entre plusieurs personnes', async () => {
    const { page } = phone
    const sheet = page.getByRole('dialog')
    const group = sheet.getByRole('group', { name: /Pour qui/ })
    const chosen = () => group.getByRole('button', { pressed: true }).allInnerTexts()
    const saved = async (table) => (await db.pool.query(`select a.display_name || coalesce(', ' || string_agg(m.display_name, ', '), '') as who
      from ${table} t join members a on a.id = t.assignee_id left join members m on m.id = any (t.also_ids)
      where t.title = 'Kermesse' and t.deleted_at is null group by a.display_name`)).rows[0]?.who
    await page.getByLabel('Ajouter une tâche').fill('Kermesse')
    await phone.button('Ajouter').click()
    await page.getByRole('group', { name: 'Compléter la tâche' }).getByRole('button', { name: 'Camille' }).click()
    const row = page.locator('.rows .row', { hasText: /Kermesse[\s\S]*Alix[\s\S]*Camille/ })
    await row.waitFor()
    await phone.button('Terminé').click()
    await phone.shot('47-taches-partagee')
    // Chacune la retrouve avec son filtre, pas avec « Nous deux ».
    for (const [name, count] of [['Camille', 1], ['Alix', 1], ['Nous deux', 0]]) {
      await phone.button(name).click()
      assert.equal(await row.count(), count, name)
    }
    await phone.button('Toutes').click()
    await row.click()
    assert.deepEqual(await chosen(), ['Alix', 'Camille'])
    await phone.shot('47-fiche-partagee')
    // « Nous deux » remplace tout ; un prénom le remplace à son tour.
    await group.getByRole('button', { name: 'Nous deux' }).click()
    assert.deepEqual(await chosen(), ['Nous deux'])
    await group.getByRole('button', { name: 'Camille' }).click()
    await phone.button('Enregistrer').click()
    await page.getByText('Tâche modifiée').waitFor()
    assert.equal(await saved('tasks'), 'Camille')
    await phone.undo()
    await row.waitFor()
    await row.click()
    await phone.button('Supprimer').click()
    await row.waitFor({ state: 'detached' })

    await phone.go('agenda')
    await phone.button('Ajouter un rendez-vous').click()
    await sheet.getByRole('textbox', { name: 'Rendez-vous', exact: true }).fill('Kermesse')
    await group.getByRole('button', { name: 'Camille' }).click()
    assert.deepEqual(await chosen(), ['Alix', 'Camille'])
    // Deux rappels : « 1 h avant » est déjà choisi, « La veille » s'ajoute.
    const alerts = sheet.getByRole('group', { name: /Rappel sur/ })
    const ringing = () => alerts.getByRole('button', { pressed: true }).allInnerTexts()
    await sheet.getByLabel('Début').fill('23:30')
    await alerts.getByRole('button', { name: 'La veille' }).click()
    assert.deepEqual(await ringing(), ['1 h avant', 'La veille'])
    await sheet.getByText('Rappels la veille à 18 h et une heure avant.').waitFor()
    await alerts.getByRole('button', { name: 'Aucun' }).click()
    assert.deepEqual(await ringing(), ['Aucun'])
    await alerts.getByRole('button', { name: 'La veille' }).click()
    await alerts.getByRole('button', { name: '1 h avant' }).click()
    await phone.page.waitForTimeout(300)
    await phone.shot('47-rendez-vous-partage')
    await phone.button('Enregistrer').click()
    await page.getByText('Rendez-vous enregistré').waitFor()
    assert.equal(await saved('events'), 'Alix, Camille')
    assert.equal((await db.pool.query(`select reminder from events where title = 'Kermesse'`)).rows[0].reminder, 'hour+eve')
    await phone.button('Jour').click()
    await row.waitFor()
    await phone.shot('47-agenda-partage')
    await phone.button('Semaine').click()
    await page.locator('.mini', { hasText: /Kermesse[\s\S]*Alix[\s\S]*Camille/ }).waitFor()
    await phone.noOverflow()
    await phone.shot('47-semaine-partagee')
    await phone.button('Jour').click()
    await row.click()
    await phone.button('Supprimer').click()
    await row.waitFor({ state: 'detached' })
  })

  await step('un texte long reste visible en entier, dans chaque onglet', async () => {
    const { page } = second
    const sheet = page.getByRole('dialog')
    const long = 'Appeler le garage pour la révision de la voiture, demander un devis pour les pneus et réserver une date en février'
    const whole = async (field, name, text = long) => {
      await field.fill(text)
      const size = await field.evaluate((e) => ({ hidden: e.scrollHeight - e.clientHeight, aside: e.scrollWidth - e.clientWidth, lines: e.clientHeight }))
      assert.ok(size.hidden <= 0 && size.aside <= 0 && size.lines > 60, `${name} : ${JSON.stringify(size)}`)
    }
    await second.go('taches')
    await whole(page.getByLabel('Ajouter une tâche'), 'tâche')
    await second.shot('45-tache-longue')
    await page.keyboard.press('Enter')
    await page.getByText(`Ajoutée : ${long}`).waitFor()
    assert.equal(await page.locator('.fresh p').evaluate((e) => e.scrollWidth <= e.clientWidth), true)
    await second.shot('45-tache-longue-ajoutee')
    await second.button('Plus…').click()
    await whole(sheet.getByRole('textbox', { name: 'Tâche', exact: true }), 'fiche de tâche')
    // Un retour à la ligne collé devient une espace ; des espaces seules ne s'enregistrent pas.
    await sheet.getByRole('textbox', { name: 'Tâche', exact: true }).fill('Appeler\nle garage')
    assert.equal(await sheet.getByRole('textbox', { name: 'Tâche', exact: true }).inputValue(), 'Appeler le garage')
    await sheet.getByRole('textbox', { name: 'Tâche', exact: true }).fill('   ')
    await second.button('Enregistrer').click()
    await sheet.waitFor()
    await whole(sheet.getByRole('textbox', { name: 'Tâche', exact: true }), 'fiche de tâche')
    await whole(sheet.getByLabel('Notes'), 'notes', `${long}\n${long}\n${long}`)
    await second.shot('45-tache-longue-fiche')
    await second.button('Supprimer').click()
    await second.go('courses')
    await whole(page.getByLabel('Ajouter un article'), 'article')
    await page.getByLabel('Ajouter un article').fill('')
    for (const [path, open, label] of [['agenda', 'Ajouter un rendez-vous', 'Rendez-vous'], ['maison', 'Ajouter', 'Nom'], ['repas', 'Ajouter une recette', 'Nom']]) {
      await second.go(path)
      if (path === 'repas') await second.button('Recettes').click()
      await second.button(open).click()
      await whole(sheet.getByRole('textbox', { name: label, exact: true }), path)
      if (path !== 'repas') assert.equal(await sheet.getByRole('group', { name: /Pour qui/ }).getByRole('button', { pressed: true }).innerText(), 'Camille')
      if (path === 'repas') await whole(sheet.getByLabel('Préparation'), 'préparation', `${long}\n${long}\n${long}`)
      await second.shot(`45-${path}-long`)
      await second.cancel()
    }
    await phone.go('travail')
    await whole(phone.page.getByRole('textbox', { name: 'Ajouter au travail' }), 'travail')
    await phone.shot('45-travail-long')
    await phone.page.keyboard.press('Enter')
    await whole(phone.page.getByRole('dialog').getByLabel('Nom'), 'fiche de travail')
    await phone.cancel()
    await second.noOverflow()
    await second.go('')
    await phone.go('taches')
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
    // Une tâche cochée par erreur se retrouve, et sa note se lit.
    await tablet.page.locator('.row', { hasText: 'Emballer' }).click()
    await tablet.page.getByRole('dialog').getByText('Papier au grenier').waitFor()
    assert.equal(await tablet.page.getByRole('dialog').getByRole('textbox').count(), 0)
    await tablet.button('Fermer').click()
    await tablet.tick('Emballer les cadeaux').click()
    await tablet.page.locator('summary', { hasText: 'Terminées' }).click()
    await tablet.page.locator('.done .tick').click()
    await tablet.page.locator('.done').waitFor({ state: 'detached' })
    await tablet.go('reglages')
    await tablet.page.getByText('Cet appareil').waitFor()
    assert.equal(await tablet.page.getByText('Corbeille').count(), 0)
    assert.equal(await tablet.page.getByText('Ajouter quelqu’un').count(), 0)
    await tablet.go('')
  })

  await step('agenda : ajouter, voir en jour, semaine et mois, modifier, corbeille', async () => {
    await phone.go('agenda')
    const add = async (title, fields) => {
      await phone.button('Ajouter un rendez-vous').click()
      const sheet = phone.page.getByRole('dialog')
      await sheet.getByRole('textbox', { name: 'Rendez-vous', exact: true }).fill(title)
      await fields(sheet)
      await phone.button('Enregistrer').click()
      await phone.page.getByText('Rendez-vous enregistré').waitFor()
    }
    await add('Retrait du colis', async (sheet) => {
      await sheet.getByLabel('Début').fill('18:00')
      await sheet.getByLabel('Fin').fill('18:30')
      await sheet.getByRole('button', { name: 'Camille' }).click()
      await phone.shot('10-rendez-vous')
    })
    await add('Livraison', (sheet) => sheet.getByRole('button', { name: 'La veille' }).click())
    const rows = phone.page.locator('.rows .row')
    assert.match(await rows.nth(0).innerText(), /Journée[\s\S]*Livraison/)
    assert.match(await rows.nth(1).innerText(), /18:00[\s\S]*Retrait du colis[\s\S]*Jusqu’à 18:30[\s\S]*Camille/)
    await phone.shot('11-agenda-jour')
    await phone.button('Semaine').click()
    await phone.page.locator('.mini', { hasText: 'Livraison' }).waitFor()
    await phone.shot('12-agenda-semaine')
    await phone.button('Mois').click()
    assert.equal(await phone.page.locator('.month .dot.on').count(), 1)
    await phone.shot('13-agenda-mois')
    await phone.button('Mois suivant').click()
    await phone.page.getByText('Rien de prévu').waitFor()
    await phone.button('Aujourd’hui').click()
    await rows.nth(0).click()
    await phone.page.getByRole('textbox', { name: 'Rendez-vous', exact: true }).fill('Livraison du canapé')
    await phone.button('Enregistrer').click()
    await phone.page.getByText('Livraison du canapé').click()
    await phone.button('Supprimer').click()
    await phone.page.getByText('mis à la corbeille').waitFor()
    // Chaque semaine, avec pause pendant les vacances, puis une séance retirée.
    await db.pool.query(`update households set school_zone = 'C'`)
    await db.pool.query(`delete from school_holidays where zone = 'C'`)
    await db.pool.query(`insert into school_holidays select 'C', current_date + 6, current_date + 8`)
    await phone.page.reload()
    await phone.go('agenda')
    await add('Judo', async (sheet) => {
      await sheet.getByLabel('Début').fill('17:30')
      await sheet.getByRole('button', { name: /^Chaque / }).click()
      await sheet.getByRole('button', { name: 'Pause pendant les vacances' }).click()
      await phone.page.screenshot({ path: `${shots}14-chaque-semaine.png`, fullPage: true })
    })
    const judo = phone.page.locator('.row', { hasText: 'Judo' })
    assert.match(await judo.innerText(), /Chaque semaine/)
    await phone.button('Semaine suivante').click()
    await phone.page.getByText('Rien de prévu').waitFor()
    await db.pool.query(`delete from school_holidays where zone = 'C' and starts_on = current_date + 6`)
    await db.pool.query(`insert into school_holidays values ('C', '2099-01-01', '2099-01-02')`)
    await phone.page.reload()
    await phone.button('Semaine suivante').click()
    await judo.click()
    await phone.shot('15-retirer-une-fois')
    await phone.button(/^Retirer seulement le/).click()
    await phone.page.getByText('Rien de prévu').waitFor()
    await phone.button('Semaine suivante').click()
    await judo.waitFor()
    await judo.click()
    await phone.button('Supprimer toutes les fois').click()
    await phone.page.getByText('Rien de prévu').waitFor()
    await phone.go('')
    await phone.page.locator('.row', { hasText: 'Retrait du colis' }).waitFor()
    await second.go('agenda')
    await second.wake()
    await second.page.locator('.row', { hasText: 'Retrait du colis' }).waitFor()
  })

  await step('repas : recettes, semaine, courses additionnées', async () => {
    await phone.go('repas')
    await phone.button('Recettes').click()
    const recipe = async (name, ingredients) => {
      await phone.button('Ajouter une recette').click()
      await phone.page.getByLabel('Nom').fill(name)
      await phone.page.getByLabel('Ingrédients').fill(ingredients)
      await phone.button('Enregistrer').click()
      await phone.page.locator('.row', { hasText: name }).waitFor()
    }
    await recipe('Quiche', '1 pâte brisée\n3 œufs\n20 cl de crème\n250 g beurre')
    await recipe('Omelette', '6 œufs\nSel')
    await phone.shot('14-recettes')
    await phone.button('Semaine').click()
    // La semaine prochaine, pour ne pas dépendre du jour de l'essai.
    await phone.button('Semaine suivante').click()
    const choose = async (weekday, pick) => {
      await phone.page.locator('.meals .row', { hasText: weekday }).click()
      await pick(phone.page.getByRole('dialog'))
      await phone.page.getByRole('dialog').waitFor({ state: 'detached' })
    }
    await choose('Lundi', (s) => s.getByRole('button', { name: 'Quiche' }).click())
    await choose('Mardi', (s) => s.getByRole('button', { name: 'Omelette' }).click())
    await choose('Mercredi', async (s) => {
      await s.getByLabel('Ou écrire un repas').fill('Restaurant')
      await phone.shot('15-choisir-repas')
      await s.getByRole('button', { name: 'OK' }).click()
    })
    // Un soir vidé par erreur revient d'un appui.
    await choose('Mardi', (s) => s.getByRole('button', { name: 'Vider ce soir-là' }).click())
    await phone.page.getByText('Soir vidé').waitFor()
    await phone.undo()
    await phone.page.locator('.meals .row', { hasText: /Mardi[\s\S]*Omelette/ }).waitFor()
    await phone.shot('16-repas')
    await phone.button('Préparer les courses').click()
    const needs = phone.page.getByRole('dialog')
    // Rien ne part dans les courses sans avoir été coché.
    assert.equal(await needs.locator('.row[aria-pressed=true]').count(), 0)
    await phone.shot('17-ce-qui-manque')
    await phone.button('Tout cocher').click()
    assert.match(await needs.locator('.row', { hasText: 'Œufs' }).innerText(), /9$/)
    assert.equal(await needs.locator('.row', { hasText: 'Beurre' }).getAttribute('aria-pressed'), 'false')
    await needs.locator('.row', { hasText: 'Sel' }).click()
    await phone.shot('17-preparer-courses')
    await phone.button('Ajouter 3 articles aux courses').click()
    await phone.button('Voir').click()
    await phone.page.locator('.row', { hasText: 'Pâte brisée' }).waitFor()
    assert.match(await phone.page.locator('.row', { hasText: 'Crème' }).innerText(), /20 cl/)
    assert.equal(await phone.page.locator('.row', { hasText: 'Sel' }).count(), 0)
    await db.pool.query(`update meals set day = $1 where label = 'Quiche'`, [day(0)])
    await phone.go('')
    await phone.wake()
    await phone.page.locator('.tile', { hasText: 'Quiche' }).waitFor()
  })

  await step('cuisiner : la recette du jour se lit, se coche, et se modifie à part', async () => {
    const { page } = phone
    await db.pool.query(`update recipes set instructions = $1 where name = 'Quiche'`, ['1. Préchauffer le four à 180 °C.\n2. Étaler la pâte dans un moule, puis la piquer.\nBattre les œufs et la crème, verser sur la pâte.\nEnfourner 35 min.'])
    await phone.wake()
    await page.locator('.tile', { hasText: 'Quiche' }).click()
    await page.getByRole('heading', { name: 'Quiche' }).waitFor()
    await page.getByText('Ce soir').waitFor()
    assert.equal(await page.getByRole('textbox').count(), 0)
    const first = page.locator('ol .row').first()
    assert.match(await first.innerText(), /^1\s+Préchauffer le four/)
    await first.click()
    await page.locator('.row', { hasText: '3 œufs' }).click()
    await phone.shot('18-cuisiner')
    // Ce qui est coché reste après un passage par une autre page.
    await phone.button('Retour').click()
    await page.locator('.tile', { hasText: 'Quiche' }).click()
    assert.equal(await first.getAttribute('aria-pressed'), 'true')
    await phone.button('Modifier la recette').click()
    await page.getByLabel('Nom').fill('Quiche maison')
    await phone.button('Enregistrer').click()
    await page.getByRole('heading', { name: 'Quiche maison' }).waitFor()
    // Depuis les recettes, le retour ramène aux recettes.
    await phone.go('repas')
    await phone.button('Recettes').click()
    await page.locator('.row', { hasText: 'Omelette' }).click()
    await page.getByRole('heading', { name: 'Omelette' }).waitFor()
    await page.getByText('Aucune étape écrite').waitFor()
    await phone.button('Retour').click()
    await phone.button('Ajouter une recette').waitFor()

    // L'historique : un soir passé compte, ce soir pas encore.
    await phone.button('Historique').click()
    await page.getByText('Rien pour l’instant').waitFor()
    await db.pool.query(`insert into meals (household_id, day, recipe_id, label) select household_id, $1::date, id, name from recipes where name = 'Omelette'
      union all select household_id, $2::date, null, 'Restaurant' from recipes where name = 'Omelette'`, [day(-400), day(-3)])
    await phone.wake()
    await page.locator('.row', { hasText: 'Omelette' }).waitFor()
    assert.equal(await page.locator('.rows .row').count(), 1)
    await phone.shot('18-historique')
    await page.locator('.row', { hasText: 'Omelette' }).click()
    await page.locator('.plain li').waitFor()
    const planned = async () => (await db.pool.query('select label from meals where day = $1', [day(0)])).rows[0].label
    await phone.button('Je la fais ce soir').click()
    await page.getByText('Notée pour ce soir').waitFor()
    assert.equal(await planned(), 'Omelette')
    await phone.undo()
    await phone.button('Je la fais ce soir').waitFor()
    await page.waitForTimeout(300)
    assert.match(await planned(), /Quiche/)
    await phone.go('recettes')
    await page.locator('.row', { hasText: /Omelette.*faite le/ }).waitFor()
    await phone.shot('14-recettes')
    await phone.go('')
  })

  const dictate = async (device, said, items) => {
    Object.assign(openai, { said, items, calls: [] })
    await device.page.getByRole('button', { name: /Appuie et parle/ }).click()
    await device.page.getByText('Je t’écoute').waitFor()
    await device.page.waitForTimeout(1200)
    await device.page.getByRole('button', { name: 'J’ai fini' }).click()
  }
  const heard = (kind, title, fields = {}) => ({ kind, title, quantity: null, date: null, time: null, end_time: null, person: null, ...fields })
  const counts = async () => (await db.pool.query('select (select count(*) from events) e, (select count(*) from tasks) t, (select count(*) from shopping_items) s')).rows[0]

  await step('assistant : propose, laisse corriger et retirer, n’écrit qu’après accord', async () => {
    const before = await counts()
    await dictate(phone, 'Garage demain à 9 heures, ajoute du lait et deux baguettes', [
      heard('event', 'Garage', { date: day(1), time: '09:00' }),
      heard('shopping', 'Lait'), heard('shopping', 'Baguettes', { quantity: '2' }),
      heard('task', 'Réserver la piscine', { person: 'nous' }),
    ])
    await phone.page.getByText('Je peux ajouter').waitFor()
    await phone.shot('18-assistant')
    assert.match(await phone.page.locator('.proposal').first().innerText(), /Garage[\s\S]*à 09:00, pour Alix/)
    assert.deepEqual(await counts(), before)
    await phone.button('Corriger').click()
    await phone.page.getByRole('dialog').last().getByRole('button', { name: 'Camille' }).click()
    await phone.button('Enregistrer').click()
    await phone.page.locator('.proposal', { hasText: 'pour Alix, Camille' }).waitFor()
    await phone.page.locator('.proposal', { hasText: 'piscine' }).getByRole('button', { name: 'Retirer' }).click()
    await phone.button('Valider').click()
    await phone.page.getByText('C’est ajouté').waitFor()
    const after = await counts()
    assert.deepEqual([after.e - before.e, after.t - before.t, after.s - before.s], [1, 0, 2])
  })

  await step('assistant : rien du foyer ne part chez OpenAI, la clé reste sur le serveur', async () => {
    assert.deepEqual(openai.calls.map((c) => c.url), ['/openai/audio/transcriptions', '/openai/responses'])
    assert.ok(openai.calls.every((c) => c.key === 'Bearer cle-essai'))
    assert.ok(openai.calls[0].body.length > 1000)
    const sent = JSON.parse(openai.calls[1].body)
    assert.equal(sent.store, false)
    assert.doesNotMatch(JSON.stringify(sent), /Alix|Camille|Beurre|plombier|Quiche/)
    assert.equal((await fn('assistant', { audio: '', type: 'audio/webm' }, { apikey: 'local' })).status, 401)
    assert.equal((await db.pool.query('select spent from private.ai_usage')).rows[0].spent, String(Math.ceil(4 * 75 + 500 * 0.2 + 100 * 1.2)))
  })

  await step('assistant : un refus d’OpenAI est expliqué et ne compte pas dans le plafond', async () => {
    const spent = async () => Number((await db.pool.query('select spent from private.ai_usage')).rows[0].spent)
    for (const [refuse, cost] of [['transcriptions', 0], ['responses', 4 * 75]]) {
      const before = await spent()
      openai.refuse = refuse
      await dictate(phone, 'Ajoute du lait', [])
      await phone.page.getByText('n’a pas accès au modèle').waitFor()
      await phone.cancel()
      assert.equal(await spent(), before + cost)
    }
    openai.refuse = ''
  })

  await step('assistant : rien à ajouter, puis plafond de 5 $ atteint', async () => {
    const before = await counts()
    await dictate(phone, 'Il fait beau', [])
    await phone.page.getByText('mais rien à ajouter').waitFor()
    await phone.cancel()
    await db.pool.query('update private.ai_usage set spent = 4980000')
    await dictate(phone, 'Ajoute du lait', [heard('shopping', 'Lait')])
    await phone.page.getByText('En pause jusqu’au').waitFor()
    assert.equal(openai.calls.length, 0)
    await phone.shot('19-plafond')
    await phone.button('Fermer').click()
    assert.deepEqual(await counts(), before)
    await db.pool.query('update private.ai_usage set spent = 420000')
    await phone.go('reglages')
    await phone.page.getByText('0,42 $ utilisés ce mois-ci').waitFor()
  })

  await step('repas sans recette : par son IA, réponse collée, puis IA intégrée', async () => {
    const page = phone.page
    await phone.context.route(/^https:\/\/(claude\.ai|chatgpt\.com|gemini\.google\.com)/, (route) => route.fulfill({ body: 'Autre IA' }))
    const write = async (weekday, text) => {
      await page.locator('.meals .row', { hasText: weekday }).click()
      await page.getByLabel('Ou écrire un repas').fill(text)
      await phone.button('OK').click()
      await page.getByRole('dialog').waitFor({ state: 'detached' })
    }
    const evening = (weekday) => page.locator('.meals .row', { hasText: weekday })
    await phone.go('repas')
    for (let i = 0; i < 2; i++) await phone.button('Semaine suivante').click()
    await write('Lundi', 'carbo')
    await write('Mardi', 'Curry de poulet')
    await write('Mercredi', 'Restaurant')
    await evening('Lundi').getByText('Recette à créer').waitFor()
    await evening('Mercredi').getByText('Rien à acheter').waitFor()
    await phone.shot('30-repas-sans-recette')

    // Une autre IA : le texte part dans le presse-papiers, la réponse revient collée.
    await phone.button('Préparer les courses').click()
    await phone.shot('31-ton-ia')
    await page.locator('summary', { hasText: 'changer' }).click()
    await phone.button('ChatGPT').click()
    await phone.button('6').click()
    const opened = phone.context.waitForEvent('page')
    await phone.button('Copier et ouvrir ChatGPT').click()
    const other = await opened
    assert.match(other.url(), /chatgpt\.com/)
    await other.close()
    await page.bringToFront()
    const copied = await page.evaluate(() => navigator.clipboard.readText())
    assert.match(copied, /pour 6 personnes/)
    assert.match(copied, /Restaurant \(rien à acheter\)/)
    const [, dd, mm] = copied.match(/Lundi (\d+)\S* (\S+) \d{4} : carbo/)
    const month = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'].indexOf(mm) + 1
    await page.getByLabel('Réponse de l’IA').fill(`Voici !\n\n**REPAS ${dd}/${month} : Pâtes carbonara**\n**INGRÉDIENTS :**\n- 600 g pâtes\n- 6 œufs\n**PRÉPARATION :**\n1. Cuire.`)
    await phone.shot('32-reponse')
    await phone.button('Lire les recettes').click()
    await page.getByText('Ça te va ?').waitFor()
    await phone.button('Corriger').click()
    await page.getByLabel('Nom').fill('Carbonara maison')
    await phone.button('Enregistrer').click()
    await phone.button('Voir').click()
    await phone.shot('33-relire')
    await phone.button('Garder et choisir les courses').click()
    await page.getByRole('dialog').locator('.row', { hasText: 'Pâtes' }).waitFor()
    await phone.shot('34-courses')
    await phone.cancel()
    assert.match(await evening('Lundi').innerText(), /Carbonara maison\s+Recette prête/)

    // L'IA intégrée, en second choix : seuls les noms des repas et le nombre de personnes partent.
    Object.assign(openai, { calls: [], recipes: [{ number: 1, name: 'Curry', ingredients: ['600 g poulet', 'Curry'], instructions: 'Mijoter.' }] })
    await phone.button('Préparer les courses').click()
    await phone.button('Copier et ouvrir ChatGPT').waitFor()
    await phone.button('Continuer sans ces recettes').waitFor()
    await phone.button('Laisser Mon Assistant écrire').click()
    await phone.shot('35-ia-integree')
    await phone.button('Écrire 1 recette').click()
    await phone.button('Garder et choisir les courses').click()
    await page.getByRole('dialog').locator('.row', { hasText: 'Poulet' }).waitFor()
    await phone.cancel()
    const sent = JSON.parse(openai.calls[0].body)
    assert.equal(sent.input[1].content, '1. Curry de poulet')
    assert.doesNotMatch(JSON.stringify(sent), /Alix|Camille|Noa|carbo/i)
    openai.recipes = null

    // Claude : la recette arrive seule pendant que le panneau est ouvert.
    await write('Jeudi', 'Chili')
    await phone.button('Préparer les courses').click()
    await page.locator('summary', { hasText: 'changer' }).click()
    await phone.button('Claude').click()
    const tab = phone.context.waitForEvent('page')
    await phone.button('Copier et ouvrir Claude').click()
    await (await tab).close()
    await page.bringToFront()
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /avec le connecteur/)
    await page.getByText('Colle-le dans Claude').waitFor()
    await phone.shot('36-attente-claude')
    const { rows: [thursday] } = await db.pool.query(`select day::text from meals where label = 'Chili'`)
    const alix = (await db.pool.query(`select id from auth.users where email = 'alix@example.com'`)).rows[0].id
    await fetch(`${backend.url}/functions/v1/claude`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18', Authorization: `Bearer ${token(alix, { client_id: 'client-claude' })}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ajouter', arguments: { items: [
        { kind: 'recipe', title: 'Chili doux', date: thursday.day, ingredients: ['500 g haricots rouges'] },
      ] } } }),
    })
    await phone.wake()
    await page.getByText('C’est arrivé').waitFor()
    await phone.button('Choisir les courses').click()
    await page.getByRole('dialog').locator('.row', { hasText: 'Haricots rouges' }).click()
    await phone.button('Ajouter 1 article aux courses').click()
    await phone.go('courses')
    await page.locator('.row', { hasText: 'Haricots rouges' }).waitFor()
    await phone.go('repas')
    for (let i = 0; i < 2; i++) await phone.button('Semaine suivante').click()
    await evening('Jeudi').click()
    await phone.button('Voir la recette').click()
    await page.getByRole('heading', { name: 'Chili doux' }).waitFor()
    await page.locator('.row', { hasText: '500 g haricots rouges' }).waitFor()
    await phone.button('Retour').click()
    await phone.button('Préparer les courses').waitFor()
  })

  await step('Claude : accord donné dans l’application, puis ajout sans rien lire', async () => {
    const mcp = (jwt, method, params = {}) => fetch(`${backend.url}/functions/v1/claude`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18', ...(jwt && { Authorization: `Bearer ${jwt}` }) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
    const result = async (response) => {
      const text = await response.text()
      return JSON.parse(text.startsWith('{') ? text : text.match(/^data: (.*)$/m)[1]).result
    }
    // Sans accord : refus, avec l'adresse qui permet à Claude de le demander.
    const refused = await mcp(null, 'tools/list')
    assert.equal(refused.status, 401)
    const where = refused.headers.get('www-authenticate').match(/^Bearer resource_metadata="(.*)"$/)[1]
    const about = await (await fetch(where)).json()
    assert.deepEqual([about.resource, about.authorization_servers], [`${backend.url}/functions/v1/claude`, [`${backend.url}/auth/v1`]])

    const page = await phone.context.newPage()
    await page.route('https://claude.ai/**', (route) => route.fulfill({ body: 'Retour dans Claude' }))
    // Une autre application que Claude est arrêtée avant toute question.
    backend.oauth.redirect = 'https://claude.ai.example.com/retour'
    await page.goto('http://localhost:5480/?authorization_id=autre')
    await page.getByText('ne vient pas de Claude').waitFor()
    assert.equal(await page.getByRole('button', { name: 'Autoriser' }).count(), 0)
    backend.oauth.redirect = 'https://claude.ai/api/mcp/auth_callback'
    await page.goto('http://localhost:5480/?authorization_id=demande')
    await page.getByRole('button', { name: 'Autoriser' }).waitFor()
    await page.screenshot({ path: `${shots}21-claude-accord.png` })
    await page.getByRole('button', { name: 'Autoriser' }).click()
    await page.getByText('Retour dans Claude').waitFor()
    assert.match(page.url(), /code=essai/)
    assert.deepEqual(backend.oauth.answers, ['approve'])
    await page.close()

    const alix = (await db.pool.query(`select id from auth.users where email = 'alix@example.com'`)).rows[0].id
    // Le jeton de l'application elle-même n'ouvre pas ce connecteur.
    assert.equal((await mcp(token(alix), 'tools/list')).status, 401)
    const jwt = token(alix, { client_id: 'client-claude' })
    const opened = await result(await mcp(jwt, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'essai', version: '1' } }))
    assert.equal(opened.serverInfo.name, 'mon-assistant')
    const { tools } = await result(await mcp(jwt, 'tools/list'))
    assert.deepEqual(tools.map((t) => t.name), ['ajouter'])
    const call = async (items) => result(await mcp(jwt, 'tools/call', { name: 'ajouter', arguments: { items } }))
    const before = await counts()
    const done = await call([
      { kind: 'event', title: 'Dentiste', date: day(2), time: '14:30' },
      { kind: 'task', title: 'Appeler l’école', person: 'Camille' },
      { kind: 'shopping', title: 'Farine', quantity: '1 kg' },
    ])
    assert.equal(done.content[0].text, '3 éléments ajoutés.')
    const unknown = await call([{ kind: 'task', title: 'Rien', person: 'Zoé' }])
    assert.ok(unknown.isError)
    assert.match(unknown.content[0].text, /Personne inconnue : Zoé. Rien n'a été ajouté/)
    assert.ok((await call([{ kind: 'event', title: 'Sans date' }])).isError)
    const after = await counts()
    assert.deepEqual([after.e - before.e, after.t - before.t, after.s - before.s], [1, 1, 1])
    const read = await fetch(`${backend.url}/rest/v1/tasks?select=*`, { headers: { Authorization: `Bearer ${jwt}` } })
    assert.deepEqual(await read.json(), [])

    await phone.go('')
    await phone.go('reglages')
    await phone.page.getByText('jamais lire').scrollIntoViewIfNeeded()
    await phone.shot('22-claude-reglages')
    await phone.button('Déconnecter Claude').click()
    await phone.button('Copier l’adresse').waitFor()
    await phone.wake()
  })

  await step('météo : ajouter un lieu, prévisions, panne, lieu de l’accueil', async () => {
    const { page } = phone
    await phone.go('')
    await page.locator('.tile', { hasText: 'Choisir un lieu' }).click()
    await phone.button('Ajouter un lieu').click()
    await page.getByLabel('Ajouter une ville').fill('Zzz')
    await page.getByText('Aucune ville trouvée').waitFor()
    await page.getByLabel('Ajouter une ville').fill('Valb')
    await page.getByRole('dialog').getByText('Département, France').click()
    // Le message s'affiche dans le panneau ouvert, pas derrière lui.
    await page.getByRole('dialog').getByText('Valbourg ajouté').waitFor()
    await phone.shot('30-lieux')
    await phone.button('Terminé').click()
    await page.getByText('Ressenti 6°, vent 15 km/h').waitFor()
    await page.getByRole('heading', { name: /^Pluie (demain )?vers \d+ h$/ }).waitFor()
    await page.getByText('2,4 mm d’eau prévus dans les 24 h').waitFor()
    assert.equal(await page.locator('.hours li').count(), 24)
    assert.deepEqual(await page.locator('.hours .water').filter({ hasText: 'mm' }).allTextContents(), ['2,4 mm'])
    assert.deepEqual(await page.locator('.forecast .water').allTextContents(), ['2,4 mm', '5,2 mm', '24 mm'])
    assert.equal(await page.locator('.forecast li').count(), 7)
    await page.screenshot({ path: `${shots}31-meteo.png`, fullPage: true })
    // Au kilomètre près, et rien d'autre que la ville.
    // L'iPad se relit tout seul chaque minute : ses demandes ne comptent pas ici.
    const asked = weather.asked.filter((a) => a.page === page && a.url.pathname === '/v1/forecast')
    assert.equal(asked.length, 1)
    assert.equal(asked[0].url.searchParams.get('latitude'), '44.12')
    await db.pool.query(`insert into weather_places (household_id, name, latitude, longitude) select id, 'Plage', 43, 1 from households`)
    await phone.wake()
    await phone.button('Plage').waitFor()
    await phone.go('')
    await page.locator('.tile', { hasText: 'Météo, Valbourg' }).getByText('8°, éclaircies').waitFor()
    await page.locator('.tile', { hasText: 'Météo, Valbourg' }).getByText(/vers \d+ h, 2,4 mm$/).waitFor()
    // Panne : les dernières prévisions restent, avec leur heure.
    weather.down = true
    await page.evaluate(() => {
      const kept = JSON.parse(localStorage.getItem('mon-assistant-meteo'))
      for (const k in kept) kept[k].at -= 3_600_000
      localStorage.setItem('mon-assistant-meteo', JSON.stringify(kept))
    })
    await phone.go('meteo')
    await page.getByText('Voici les prévisions reçues à').waitFor()
    await page.getByText('Ressenti 6°').waitFor()
    await phone.shot('32-meteo-panne')
    await phone.button('Plage').click()
    await page.getByText('Nouvel essai dans quelques minutes').waitFor()
    weather.down = false
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await page.getByText('Météo indisponible').waitFor({ state: 'detached' })
    await phone.button('Gérer mes lieux').click()
    await phone.button('Mettre Plage sur l’accueil').click()
    await phone.button('Retirer Valbourg').click()
    await page.getByRole('button', { name: 'Retirer Valbourg' }).waitFor({ state: 'detached' })
    await phone.button('Terminé').click()
    await phone.go('')
    await page.locator('.tile', { hasText: 'Météo, Plage' }).waitFor()
  })

  await step('maison : fiche, échéance dans les tâches, « C’est fait », historique, annulation', async () => {
    const { page } = phone
    await page.locator('.tile', { hasText: 'Rien d’urgent' }).click()
    const add = async (title, fields) => {
      await phone.button('Ajouter').click()
      const sheet = page.getByRole('dialog')
      await sheet.getByLabel('Nom').fill(title)
      await fields(sheet)
      await phone.button('Enregistrer').click()
      await page.locator('.row', { hasText: title }).waitFor()
    }
    await add('Contrôler l’eau', async (s) => {
      await s.getByRole('button', { name: 'Piscine' }).click()
      await s.getByLabel('Prochaine échéance').fill(day(-1))
      await s.getByRole('button', { name: 'Tous les 3 mois' }).click()
      // Pour elle seule : on retire la personne choisie d'avance.
      await s.getByRole('button', { name: 'Alix' }).click()
      await s.getByRole('button', { name: 'Camille' }).click()
      await page.screenshot({ path: `${shots}33-fiche-ajout.png` })
    })
    await add('Refaire la terrasse', async (s) => {
      await s.getByRole('button', { name: 'Travaux' }).click()
      await s.getByRole('button', { name: 'En cours' }).click()
    })
    await add('Lave-linge', async (s) => {
      await s.getByRole('button', { name: 'Équipements' }).click()
      await s.getByLabel('Garantie').fill('2099-03-12')
    })
    await page.getByText('Garantie jusqu’au 12 mars 2099').waitFor()
    await page.locator('.toast').waitFor({ state: 'detached', timeout: 12_000 })
    await phone.shot('34-maison')

    await phone.go('')
    const task = page.locator('.row', { hasText: 'Contrôler l’eau' })
    assert.match(await task.innerText(), /En retard depuis hier, Maison[\s\S]*Camille/)
    await page.screenshot({ path: `${shots}35-accueil.png`, fullPage: true })
    await phone.go('taches')
    await phone.button('Alix').click()
    assert.equal(await task.count(), 0)
    await phone.button('Camille').click()
    await phone.tick('Contrôler l’eau').click()
    await page.getByText('Prochaine fois').waitFor()
    await task.waitFor({ state: 'detached' })
    await phone.undo()
    await task.waitFor()
    await phone.button('Toutes').click()

    await phone.go('maison')
    await task.click()
    await page.getByLabel('Ce qui a été fait').fill('pH 7,2')
    await phone.button('C’est fait aujourd’hui').click()
    await page.getByText('Prochaine fois').waitFor()
    await task.click()
    await page.locator('.history li', { hasText: 'pH 7,2' }).waitFor()
    assert.equal(await page.locator('.history li').count(), 1)
    await phone.shot('36-fiche')
    await phone.button('Modifier').click()
    await page.getByLabel('Notes').fill('Bandelettes au garage')
    await phone.button('Enregistrer').click()
    await task.click()
    await page.getByText('Bandelettes au garage').waitFor()
    await phone.button('Fermer').click()

    await page.locator('.row', { hasText: 'Refaire la terrasse' }).click()
    await phone.button('Modifier').click()
    await phone.button('Supprimer').click()
    await page.getByText('Fiche mise à la corbeille').waitFor()
    await phone.go('reglages')
    await phone.button('Ouvrir la corbeille').click()
    await page.locator('li', { hasText: 'Refaire la terrasse' }).getByRole('button', { name: 'Restaurer' }).click()
    await phone.go('maison')
    await page.locator('.row', { hasText: 'Refaire la terrasse' }).waitFor()

    // L'iPad voit et coche, sans modifier.
    await tablet.go('maison')
    await tablet.wake()
    await tablet.page.locator('.row', { hasText: 'Lave-linge' }).click()
    assert.equal(await tablet.button('Modifier').count(), 0)
    await tablet.button('Fermer').click()
    await tablet.go('meteo')
    await tablet.page.getByText('Ressenti 6°').waitFor()
    assert.equal(await tablet.button('Gérer mes lieux').count(), 0)
    await tablet.go('')
  })

  await step('travail : privé, dates à tenir, proposition, concentration, voix, Claude', async () => {
    const { page } = phone
    const sheet = page.getByRole('dialog').last()
    const card = (title) => page.locator('section.card', { has: page.getByRole('heading', { name: title, exact: true }) })
    await phone.go('travail')
    await page.getByText('Visible par toi seul').waitFor()
    const add = async (kind, title, date) => {
      // Une seule barre : le micro laisse sa place à « Ajouter » dès qu'on écrit, et la fiche s'ouvre déjà nommée.
      await phone.button('Parler').waitFor()
      await page.getByRole('textbox', { name: 'Ajouter au travail' }).fill(title)
      assert.equal(await phone.button('Parler').count(), 0)
      if (kind === 'À rendre') await phone.shot('40-travail-barre')
      await phone.button('Ajouter').click()
      await sheet.getByRole('button', { name: kind, exact: true }).click()
      assert.equal(await sheet.getByLabel(kind === 'À rendre' ? 'Document à rendre' : kind === 'Réponse' ? 'Réponse à quoi, ou de qui ?' : 'Nom').inputValue(), title)
      if (date !== undefined) await sheet.locator('input[type=date]').fill(date)
    }
    const save = async () => {
      await sheet.getByRole('button', { name: 'Enregistrer' }).click()
      await page.getByText('Ajouté au travail').waitFor()
    }
    // Assez loin pour contenir un jour de semaine libre.
    await add('À rendre', 'Rapport trimestriel', day(6))
    await sheet.getByText(/Rappel à 8 h : .*,.*,/).waitFor()
    await phone.shot('40-travail-ajout')
    await save()
    await add('Réponse', 'Devis du fournisseur', day(-1))
    await sheet.getByText('Aucune alerte à venir').waitFor()
    await save()
    // Le « + » d'une tuile ouvre directement le bon type.
    await phone.button('Ajouter une tâche ou un rendu').click()
    assert.equal(await sheet.getByRole('button', { name: 'Tâche', exact: true }).getAttribute('aria-pressed'), 'true')
    await phone.button('Annuler').click()
    await phone.button('Prévoir une concentration').click()
    await sheet.getByText('Pendant').waitFor()
    await phone.button('Annuler').click()
    await phone.button('Ajouter une réunion').click()
    await sheet.getByLabel('Nom').fill('Point du soir')
    await sheet.locator('input[type=date]').fill(day(0))
    await sheet.getByLabel('Début').fill('23:58')
    await sheet.getByLabel('Lieu ou lien').fill('https://visio.example/abc')
    await sheet.getByRole('link', { name: 'Ouvrir le lien' }).waitFor()
    await save()
    await add('Tâche', 'Trier les dossiers')
    await save()
    await card('Tâches et rendus').locator('li', { hasText: 'Rapport trimestriel' }).getByText('6 jours').waitFor()
    await card('Tâches et rendus').locator('li', { hasText: 'Devis' }).getByText('Hier').waitFor()
    await card('Prochaines réunions').getByText('Point du soir').waitFor()
    await card('Tâches et rendus').getByText('Sans date').waitFor()

    // Proposition : réserver du temps, puis relancer.
    await page.getByText('tu n’as pas prévu de temps').waitFor()
    await phone.shot('41-travail')
    await phone.button('Réserver ce temps').click()
    await page.getByText('Temps de concentration réservé').waitFor()
    await card('Tâches et rendus').getByText('1 h 30 de prévu').waitFor()
    await phone.button('Me le rappeler').click()
    await page.getByText('Rappel ajouté pour demain').waitFor()
    assert.equal(await page.locator('.suggestion').count(), 0)
    await card('Tâches et rendus').locator('li', { hasText: 'Relancer : Devis' }).getByText('Demain à 09:00').waitFor()

    // Une durée lance tout de suite ; le temps continue si l'application se ferme.
    await phone.button('45 min').click()
    await page.waitForFunction(() => /^44:5\d$/.test(document.querySelector('[role=timer]')?.textContent))
    await sheet.getByText(/Ne pas déranger, et choisis 45 min\./).waitFor()
    await phone.shot('42-concentration-directe')
    await page.reload()
    await page.getByRole('button', { name: /^En cours, encore 44:\d\d$/ }).click()
    await phone.button('Arrêter').click()
    await phone.button('1 h 15').click()
    await sheet.getByText(/choisis 2 h \(.*coupe-le à la fin/).waitFor()
    await phone.button('Arrêter').click()

    // Concentration : minuteur, pause, fini. Le temps suit l'horloge.
    await page.getByRole('list', { name: 'Concentrations prévues' }).locator('.row').first().click()
    await phone.button('Démarrer maintenant').click()
    const left = page.getByRole('timer')
    await page.waitForFunction(() => /^1:29:5\d$/.test(document.querySelector('[role=timer]')?.textContent))
    await phone.button('Pause').click()
    const kept = await left.innerText()
    await page.waitForTimeout(1300)
    assert.equal(await left.innerText(), kept)
    await phone.button('Reprendre').click()
    await phone.shot('43-concentration')
    await phone.button('J’ai fini').click()
    await page.locator('.toast', { hasText: 'Fait' }).waitFor()
    await page.getByText('Terminé depuis 14 jours (1)').click()
    await page.locator('details').getByText('Rapport trimestriel').waitFor()
    await phone.undo()
    await page.locator('details').waitFor({ state: 'detached' })

    // Modifier, cocher.
    await card('Tâches et rendus').locator('.row', { hasText: 'Rapport trimestriel' }).click()
    await phone.button('1 semaine avant').click()
    await sheet.getByRole('button', { name: 'Enregistrer' }).click()
    await page.locator('.toast', { hasText: 'Modifié' }).waitFor()
    assert.deepEqual((await db.pool.query(`select alert_days from work_items where kind = 'document'`)).rows[0].alert_days, [7, 3, 1, 0])
    await phone.tick('Trier les dossiers').click()
    await page.locator('.toast', { hasText: 'Fait' }).waitFor()
    await card('Tâches et rendus').getByText('Trier les dossiers').waitFor({ state: 'detached' })

    // La voix depuis cet onglet reste dans cet onglet.
    await db.pool.query('delete from private.ai_usage')
    const before = await counts()
    openai.calls.length = 0
    openai.said = 'Bilan à rendre dans dix jours, et réunion budget demain à 14 heures'
    openai.items = [
      { kind: 'document', title: 'Bilan', date: day(10), time: null, end_time: null, minutes: null, place: null, alert_days: [3], waiting: null },
      { kind: 'meeting', title: 'Réunion budget', date: day(1), time: '14:00', end_time: null, minutes: null, place: 'Visio', alert_days: null, waiting: null },
    ]
    await phone.button('Parler').click()
    await page.getByText('confidentiel pour ton entreprise').waitFor()
    await page.waitForTimeout(400)
    await phone.button('J’ai fini').click()
    await page.getByText('Je peux ajouter').waitFor()
    await page.locator('.proposal', { hasText: 'Bilan' }).getByText('alertes : 3 jours avant').waitFor()
    await phone.shot('44-travail-voix')
    await page.locator('.proposal', { hasText: 'Bilan' }).getByRole('button', { name: 'Corriger' }).click()
    await sheet.getByLabel('Document à rendre').fill('Bilan annuel')
    await sheet.getByRole('button', { name: 'Enregistrer' }).click()
    await phone.button('Valider').click()
    await page.getByText('C’est ajouté').waitFor()
    assert.deepEqual(await counts(), before)
    assert.match(openai.calls[1].body.toString(), /espace de travail personnel/)
    assert.doesNotMatch(openai.calls[1].body.toString(), /Devis|Rapport trimestriel|Alix/)
    await card('Tâches et rendus').getByText('Bilan annuel').waitFor()

    // Claude, avec le jeton du responsable.
    const alix = (await db.pool.query(`select id from auth.users where email = 'alix@example.com'`)).rows[0].id
    const claude = async (item) => (await fetch(`${backend.url}/functions/v1/claude`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18', Authorization: `Bearer ${token(alix, { client_id: 'client-claude' })}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ajouter', arguments: { items: [item] } } }),
    })).text()
    assert.match(await claude({ kind: 'work', type: 'answer', title: 'Avis du service juridique', date: day(3), waiting: true }), /C'est ajouté/)
    assert.match(await claude({ kind: 'work', type: 'focus', title: 'Écrire', date: day(3) }), /time manquant/)
    await phone.wake()
    await card('Tâches et rendus').getByText('Avis du service juridique').waitFor()

    // Sur l'accueil, une seule ligne ; rien chez les autres, ni dans l'agenda commun.
    await phone.go('')
    await page.locator('.today li', { hasText: 'Point du soir' }).getByText('Travail').waitFor()
    // La première ligne dit combien il y en a au travail, même si les autres ne tiennent pas.
    await page.locator('.todo li.work').first().getByText(/· \d au travail/).waitFor()
    await phone.shot('45-accueil-travail')
    await page.locator('.today a.row').click()
    await page.getByRole('heading', { name: 'Travail', level: 1 }).waitFor()
    await phone.go('agenda')
    await page.locator('.days').waitFor()
    assert.equal(await page.getByText('Point du soir').count(), 0)
    for (const other of [second, tablet]) {
      await other.go('travail')
      await other.wake()
      await other.page.waitForTimeout(400)
      assert.equal(await other.page.getByRole('heading', { name: 'Travail', level: 1 }).count(), 0)
      assert.equal(await other.page.locator('nav a', { hasText: 'Travail' }).count(), 0)
      assert.equal(await other.page.getByText(/Point du soir|Rapport trimestriel/).count(), 0)
      await other.go('')
    }
    // Rien ne reste sur l'appareil.
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /Point du soir|Rapport trimestriel/)
    await db.pool.query(`delete from work_items where title <> 'Point du soir'`)
    await phone.wake()

    // Une tâche du jour, même parmi celles du foyer : elle se voit, s'ouvre et se coche sur place.
    await phone.go('')
    await db.pool.query(`insert into work_items (member_id, kind, title, due_on) select id, 'task', 'Relire le contrat', $1 from members where role = 'owner'`, [day(0)])
    await phone.wake()
    const relire = page.locator('.todo li.work', { hasText: 'Relire le contrat' })
    await relire.getByText('Travail', { exact: true }).waitFor()
    await phone.shot('46-accueil-tache-travail')
    await relire.locator('.row').click()
    assert.equal(await sheet.getByLabel('Nom').inputValue(), 'Relire le contrat')
    await phone.cancel()
    for (const other of [second, tablet]) {
      await other.go('')
      await other.wake()
      await other.page.waitForTimeout(400)
      assert.equal(await other.page.getByText('Relire le contrat').count(), 0)
    }
    await phone.tick('Relire le contrat').click()
    await page.locator('.toast', { hasText: 'Fait' }).waitFor()
    await relire.waitFor({ state: 'detached' })
  })

  await step('barre du bas : cinq onglets visibles, Maison en faisant glisser', async () => {
    const { page } = phone
    const bar = page.locator('nav .menu-tabs')
    const visible = () => bar.evaluate((el) => {
      const { left, right } = el.getBoundingClientRect()
      return [...el.children].filter((a) => a.getBoundingClientRect().left >= left - 1 && a.getBoundingClientRect().right <= right + 1).map((a) => a.textContent)
    })
    await phone.go('')
    await page.getByText('Bonjour Alix').waitFor()
    const before = page.viewportSize()
    for (const width of [412, 360, 390]) {
      await page.setViewportSize({ width, height: before.height })
      await bar.evaluate((el) => { el.scrollLeft = 0 })
      await page.locator('.menu-more.after').waitFor()
      assert.deepEqual(await visible(), ['Accueil', 'Agenda', 'Courses', 'Tâches', 'Repas'], `${width}`)
    }
    await phone.shot('37-onglets')
    await bar.evaluate((el) => { el.scrollLeft = 999 })
    await page.locator('.menu-more.before').waitFor()
    await page.locator('.menu-more.after').waitFor({ state: 'detached' })
    assert.deepEqual(await visible(), ['Courses', 'Tâches', 'Repas', 'Maison', 'Travail'])
    await page.locator('nav').getByRole('link', { name: 'Maison' }).click()
    await page.getByRole('heading', { name: 'Maison', level: 1 }).waitFor()
    // Par la tuile de l'accueil aussi, l'onglet ouvert se voit.
    await bar.evaluate((el) => { el.scrollLeft = 0 })
    await phone.go('')
    await page.locator('.tile[href="#/maison"]').click()
    await page.getByRole('heading', { name: 'Maison', level: 1 }).waitFor()
    assert.ok((await visible()).includes('Maison'))
    await phone.go('')
    await page.getByText('Bonjour Alix').waitFor()
    assert.ok((await visible()).includes('Accueil'))
  })

  await step('une tâche se range dans Maison, se coche, et revient dans les tâches', async () => {
    const { page } = phone
    const row = (title) => page.locator('.row', { hasText: title })
    const sheet = page.getByRole('dialog')
    await phone.go('taches')
    await page.getByLabel('Ajouter une tâche').fill('Réparer le robinet')
    await page.keyboard.press('Enter')
    await phone.button('Maison…').click()
    await sheet.getByRole('button', { name: 'Travaux' }).click()
    await page.getByText('Sans date, elle sera seulement dans Maison').waitFor()
    await phone.shot('38-ranger')
    await phone.button('Ranger dans Maison').click()
    await page.getByText('Rangé dans Maison').waitFor()
    await row('Réparer le robinet').waitFor({ state: 'detached' })
    // Annuler remet la tâche, sans laisser de fiche.
    await phone.undo()
    await row('Réparer le robinet').waitFor()
    await phone.go('maison')
    await page.getByRole('heading', { name: 'Maison', level: 1 }).waitFor()
    assert.equal(await row('Réparer le robinet').count(), 0)

    // Une tâche déjà notée, avec une date : elle reste visible dans les tâches le jour venu.
    await phone.go('taches')
    await row('Réparer le robinet').click()
    await sheet.getByLabel('Date').fill(day(0))
    await sheet.getByLabel('Répéter').selectOption('yearly')
    await sheet.getByLabel('Notes').fill('Joint de 15')
    await sheet.getByRole('button', { name: 'Maison', exact: true }).click()
    assert.equal(await sheet.getByRole('button', { name: 'Chaque année' }).getAttribute('aria-pressed'), 'true')
    await phone.button('Ranger dans Maison').click()
    await row('Réparer le robinet').filter({ hasText: 'Aujourd’hui, Maison' }).waitFor()
    const { rows: [kept] } = await db.pool.query(`select category, notes, every_months from public.home_items where title = 'Réparer le robinet' and deleted_at is null`)
    assert.deepEqual(kept, { category: 'upkeep', notes: 'Joint de 15', every_months: 12 })

    // Et retour dans les tâches.
    await phone.go('maison')
    await row('Réparer le robinet').click()
    await phone.button('Modifier').click()
    await phone.button('Remettre dans les tâches').click()
    await row('Réparer le robinet').waitFor({ state: 'detached' })
    const { rows: tasks } = await db.pool.query(`select notes, repeat, due_on from public.tasks where title = 'Réparer le robinet' and deleted_at is null`)
    assert.deepEqual(tasks, [{ notes: 'Joint de 15', repeat: 'yearly', due_on: day(0) }])
    await phone.go('taches')
    await row('Réparer le robinet').click()
    await phone.button('Supprimer').click()

    // Un chantier sans date se coche, passe dans « Déjà fait », et l'annulation le ramène « En cours ».
    await phone.go('maison')
    await phone.tick('Refaire la terrasse').click()
    await page.getByText('Fait, gardé dans l’historique').waitFor()
    await page.getByText('Déjà fait (1)').click()
    await page.locator('details .row', { hasText: 'Refaire la terrasse' }).waitFor()
    await phone.shot('39-deja-fait')
    await phone.undo()
    await page.locator('details').waitFor({ state: 'detached' })
    await row('Refaire la terrasse').filter({ hasText: 'En cours' }).waitFor()
    // Ni l'équipement, ni le chantier sur l'accès Foyer, ne se cochent.
    assert.equal(await phone.tick('Lave-linge').count(), 0)
    await tablet.go('maison')
    await tablet.wake()
    await tablet.page.locator('.row', { hasText: 'Refaire la terrasse' }).waitFor()
    assert.equal(await tablet.tick('Refaire la terrasse').count(), 0)
    await tablet.go('')
    await phone.go('')
  })

  await step('l’iPad montre tout, ajoute un rendez-vous, sans modifier', async () => {
    await tablet.wake()
    await tablet.page.locator('.meals .row', { hasText: 'Quiche' }).waitFor()
    await tablet.shot('20-ipad')
    await tablet.page.locator('.meals .row', { hasText: 'Quiche' }).click()
    await tablet.page.locator('ol .row', { hasText: 'Préchauffer' }).waitFor()
    assert.equal(await tablet.button('Modifier la recette').count(), 0)
    await tablet.shot('20-ipad-cuisiner')
    await tablet.button('Retour').click()
    await tablet.page.getByRole('link', { name: /agenda/i }).click()
    await tablet.button('Ajouter un rendez-vous').click()
    await tablet.page.getByRole('dialog').getByRole('textbox', { name: 'Rendez-vous', exact: true }).fill('Dîner')
    await tablet.button('Enregistrer').click()
    await tablet.page.locator('.row', { hasText: 'Dîner' }).waitFor()
    assert.equal(await tablet.page.locator('.row', { hasText: 'Dîner' }).isDisabled(), true)
    await tablet.page.getByRole('button', { name: 'Retour' }).click()
    await tablet.page.getByText('Repas de la semaine').waitFor()
  })

  await step('corbeille : retirer puis restaurer', async () => {
    await second.go('courses')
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
      union all select 't', title || due_on || coalesce(assignee_id::text, ''), done_at is null from tasks where deleted_at is null
      union all select 'e', title || starts_on || coalesce(start_time::text, ''), true from events where deleted_at is null
      union all select 'r', name || ingredients, true from recipes where deleted_at is null
      union all select 'm', day || label, recipe_id is not null from meals
      union all select 'h', title || coalesce(due_on::text, '') || notes, true from home_items where deleted_at is null
      union all select 'l', done_on || note, true from home_logs union all select 'p', name || latitude, true from weather_places order by 1, 2`)).rows
    const before = await state()
    await db.pool.query(`delete from tasks; delete from events; delete from meals; delete from recipes; delete from home_items; delete from weather_places; update shopping_items set label = 'Cassé'`)
    await phone.page.reload()
    await phone.page.getByText('Dernière sauvegarde').waitFor()
    await phone.button('Restaurer une sauvegarde').click()
    await phone.page.getByLabel('Fichier de sauvegarde').setInputFiles({ name: 's.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ 'sauvegarde.age': file })) })
    await phone.page.getByLabel('Clé de sauvegarde').fill(secret.slice(0, -1) + (secret.endsWith('Q') ? 'P' : 'Q'))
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
    const read = ({ body }) => {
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
      return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString())
    }
    assert.equal(read(received[0]).title, 'Sortir les poubelles')

    // Travail : seul le responsable est prévenu, avec ce qu'il faut savoir.
    received.length = 0
    await db.pool.query(`insert into work_items (member_id, kind, title, due_on, start_time, place, due_set_at)
      select m.id, 'meeting', 'Comité', x::date, x::time, 'Salle 2', now() - interval '1 day' from members m,
      (select date_trunc('minute', now() at time zone 'Europe/Paris') + interval '10 minutes' as x) d where m.display_name = 'Alix'`)
    assert.deepEqual(await (await fn('push', { action: 'remind' }, { 'x-cron-secret': cron })).json(), { sent: 1, retry: 0 })
    assert.equal(received[0].url, '/Alix')
    const notice = read(received[0])
    assert.deepEqual([notice.title, notice.url], ['Comité', '#/travail'])
    assert.match(notice.body, /^Rendez-vous (aujourd’hui|demain) à \d\d:\d\d, Salle 2$/)
    await db.pool.query(`delete from work_items where title = 'Comité'`)

    // Ajout depuis Claude : la personne connectée est prévenue, elle seule ; rien si l'ajout est refusé.
    const alix = (await db.pool.query(`select id from auth.users where email = 'alix@example.com'`)).rows[0].id
    const dictate = async (items) => {
      received.length = 0
      const response = await fetch(`${backend.url}/functions/v1/claude`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18', Authorization: `Bearer ${token(alix, { client_id: 'client-claude' })}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ajouter', arguments: { items } } }),
      })
      await response.text()
      await phone.page.waitForTimeout(700)
      return received.map((r) => [r.url, read(r)])
    }
    assert.deepEqual(await dictate([{ kind: 'event', title: 'Opticien', date: '2099-01-05', time: '14:30' }]),
      [['/Alix', { title: 'Ajouté depuis Claude', body: 'Opticien, lundi 5 janvier à 14:30', url: '#/agenda' }]])
    assert.deepEqual(await dictate([{ kind: 'shopping', title: 'Riz' }, { kind: 'task', title: 'Trier' }]),
      [['/Alix', { title: '2 ajouts depuis Claude', body: 'Riz, Trier', url: '#/' }]])
    assert.deepEqual(await dictate([{ kind: 'task', title: 'Rien', person: 'Zoé' }]), [])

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

  await step('l’accueil tient dans l’écran du téléphone, même une journée chargée', async () => {
    const { page } = phone
    const { rows: [{ household_id }] } = await db.pool.query('select household_id from public.members limit 1')
    const seed = 'Essai accueil'
    for (const [i, time] of ['00:00', '00:01', '23:57', '23:58', '23:59'].entries()) {
      await db.pool.query('insert into public.events (household_id, title, starts_on, start_time) values ($1, $2, $3, $4)', [household_id, `${seed} ${i}`, day(0), time])
    }
    for (let i = 0; i < 4; i++) {
      await db.pool.query('insert into public.tasks (household_id, title, due_on) values ($1, $2, $3)', [household_id, `${seed} : une tâche au titre assez long pour passer à la ligne ${i}`, day(0)])
    }
    await db.pool.query(`insert into work_items (member_id, kind, title, due_on) select id, 'task', $1, $2 from members where role = 'owner'`, [`${seed} travail`, day(0)])
    const before = page.viewportSize()
    await phone.go('')
    await page.reload()
    await page.locator('.today .row', { hasText: `${seed} 2` }).waitFor()
    await page.locator('.toast').waitFor({ state: 'detached', timeout: 12_000 })
    // Pixel 9a installé, dans Chrome, puis un petit téléphone.
    for (const [width, height] of [[412, 850], [412, 770], [360, 732], [390, 844]]) {
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(200)
      await page.screenshot({ path: `${shots}36-accueil-${width}x${height}.png` })
      const seen = await page.evaluate(() => ({
        scroll: document.documentElement.scrollHeight - innerHeight,
        gap: document.querySelector('.dock').getBoundingClientRect().top - document.querySelector('.below').getBoundingClientRect().bottom,
        events: document.querySelectorAll('.today li:not([hidden])').length,
        tasks: document.querySelectorAll('.todo li:not([hidden])').length,
      }))
      console.log(' ', width, height, JSON.stringify(seen))
      assert.ok(seen.scroll <= 0 && seen.gap >= 9, 'l’accueil défile')
      assert.ok(seen.events >= 1 && seen.tasks >= 1)
      assert.ok(await page.locator('.todo li', { hasText: `${seed} travail` }).isVisible(), 'la tâche du travail est masquée')
    }
    // Les rendez-vous finis partent en premier.
    assert.equal(await page.locator('.today li', { hasText: `${seed} 0` }).isVisible(), false)
    assert.equal(await page.locator('.today li', { hasText: `${seed} 2` }).isVisible(), true)
    await db.pool.query('delete from public.events where title like $1', [`${seed}%`])
    await db.pool.query('delete from public.tasks where title like $1', [`${seed}%`])
    await db.pool.query('delete from work_items where title like $1', [`${seed}%`])
    await page.reload()
    await page.locator('.row', { hasText: seed }).first().waitFor({ state: 'detached' })
    await page.setViewportSize(before)
  })

  await step('ajout rapide : les deux raccourcis, écrire puis ranger, parler et laisser trier', async () => {
    const { page } = phone
    const manifest = await (await fetch('http://localhost:5480/manifest.webmanifest')).json()
    assert.deepEqual(manifest.shortcuts.map((s) => [s.name, s.url]), [['Ajouter', './#/ajouter'], ['Parler', './#/parler']])
    for (const s of manifest.shortcuts) assert.equal((await fetch(`http://localhost:5480/${s.icons[0].src}`)).headers.get('content-type'), 'image/png')

    // Écrire, à froid : l'IA n'est jamais appelée.
    openai.calls.length = 0
    await page.goto('about:blank')
    await page.goto('http://localhost:5480/#/ajouter')
    const field = page.getByRole('textbox', { name: 'Quoi ajouter ?' })
    const place = (name) => page.getByRole('group', { name: 'Où le ranger ?' }).getByRole('button', { name: new RegExp(`^${name}`) })
    const sheet = page.getByRole('dialog').last()
    await field.waitFor()
    assert.equal(await field.evaluate((e) => e === document.activeElement), true)
    const before = await counts()
    const added = async () => { const now = await counts(); return [now.e - before.e, now.t - before.t, now.s - before.s] }
    await place('Tâche').click()
    assert.deepEqual(await added(), [0, 0, 0])
    await field.fill('Rendre les livres')
    await page.screenshot({ path: `${shots}50-ajout-rapide.png` })
    await place('Tâche').click()
    await page.locator('.toast', { hasText: 'Tâche ajoutée' }).getByRole('button', { name: 'Compléter' }).click()
    assert.equal(await sheet.getByRole('textbox', { name: 'Tâche', exact: true }).inputValue(), 'Rendre les livres')
    await sheet.getByRole('button', { name: 'Annuler' }).click()
    assert.equal(await field.inputValue(), '')
    await field.fill('Dentiste rapide')
    await place('Rendez-vous').click()
    assert.equal(await sheet.getByLabel('Rendez-vous').first().inputValue(), 'Dentiste rapide')
    await sheet.getByRole('button', { name: 'Enregistrer' }).click()
    await page.getByText('Rendez-vous enregistré').waitFor()
    await field.fill('Éponges')
    await place('Courses').click()
    await page.getByText('Ajouté aux courses').waitFor()
    await field.fill('Note de frais')
    await place('Travail').click()
    await sheet.getByRole('button', { name: 'Enregistrer' }).click()
    await page.getByText('Ajouté au travail').waitFor()
    assert.deepEqual(await added(), [1, 1, 1])
    assert.equal(openai.calls.length, 0)

    // Parler : le micro s'ouvre seul, à froid comme application déjà ouverte.
    await db.pool.query('delete from private.ai_usage')
    Object.assign(openai, {
      said: 'Coiffeur demain à 17 heures, et au boulot rapport dans dix jours et réunion demain à 14 heures',
      items: [heard('event', 'Coiffeur rapide', { date: day(1), time: '17:00' }), heard('event', 'Réunion rapide', { date: day(1), time: '14:00' })],
      work: [{ kind: 'document', title: 'Rapport rapide', date: day(10), time: null, end_time: null, minutes: null, place: null, alert_days: null, waiting: null }],
    })
    for (const cold of [true, false]) {
      if (cold) await page.goto('about:blank')
      await page.goto('http://localhost:5480/#/parler')
      await page.getByText('Je t’écoute').waitFor()
      assert.equal(await page.evaluate(() => location.hash), '#/ajouter')
      await page.waitForTimeout(500)
      if (cold) {
        await page.locator('.sheet .quiet', { hasText: /^Annuler$/ }).click()
        await page.getByRole('dialog').waitFor({ state: 'detached' })
      }
    }
    await phone.button('J’ai fini').click()
    await page.getByText('Je peux ajouter').waitFor()
    await page.locator('.proposal', { hasText: 'Rapport rapide' }).getByText('Travail · À rendre').waitFor()
    // Rangée du mauvais côté : un appui la remet au travail.
    await page.locator('.proposal', { hasText: 'Réunion rapide' }).getByRole('button', { name: 'Mettre au travail' }).click()
    await page.locator('.proposal', { hasText: 'Réunion rapide' }).getByText('Travail · Rendez-vous').waitFor()
    await page.screenshot({ path: `${shots}51-ajout-rapide-voix.png` })
    await phone.button('Valider').click()
    await page.getByText('C’est ajouté').waitFor()
    assert.deepEqual(await added(), [2, 1, 1])
    assert.deepEqual((await db.pool.query(`select kind from work_items where title like '% rapide' order by kind::text`)).rows.map((r) => r.kind), ['document', 'meeting'])
    const sent = JSON.parse(openai.calls[1].body)
    assert.deepEqual(sent.text.format.schema.required, ['items', 'work'])
    assert.doesNotMatch(JSON.stringify(sent), /Alix|Camille|Note de frais|Dentiste/)
    openai.work = undefined
    await phone.button('Retour').click()
    await page.getByText('Bonjour Alix').waitFor()

    // L'iPad partagé ne connaît pas le travail.
    await tablet.go('ajouter')
    await tablet.page.getByRole('group', { name: 'Où le ranger ?' }).waitFor()
    assert.equal(await tablet.page.getByRole('button', { name: /^Travail/ }).count(), 0)
    await tablet.page.screenshot({ path: `${shots}52-ajout-rapide-ipad.png` })
    await tablet.go('')
  })

  await step('accueil et mise en page', async () => {
    await phone.go('')
    await phone.page.getByText('Bonjour Alix').waitFor()
    await phone.page.screenshot({ path: `${shots}08-accueil.png` })
    // Ajouter ou parler reste au-dessus des onglets, sans défiler et sans cacher la fin de la page.
    const { width } = phone.page.viewportSize()
    for (const height of [850, 560]) {
      await phone.page.setViewportSize({ width, height })
      for (const path of ['', 'maison', 'travail', 'agenda', 'repas', 'recettes', 'courses', 'taches', 'ajouter']) {
        await phone.go(path)
        await phone.page.locator('.dock').waitFor()
        await phone.page.waitForTimeout(100)
        if (height === 850) await phone.page.screenshot({ path: `${shots}37-zone-${path || 'accueil'}.png` })
        const at = await phone.page.evaluate(() => {
          const place = () => document.querySelector('.dock').getBoundingClientRect()
          const { top, bottom } = place()
          scrollTo(0, document.documentElement.scrollHeight)
          const last = Math.max(...[...document.querySelectorAll('.shell > main > :not(.dock, dialog, .fit), .fit > :not(.dock, dialog)')].map((e) => e.getBoundingClientRect().bottom))
          return { docks: document.querySelectorAll('.dock').length, still: place().top === top, menu: Math.abs(document.querySelector('nav').getBoundingClientRect().top - bottom), free: top - last }
        })
        assert.ok(at.docks === 1 && at.still && at.menu <= 1 && at.free >= 0, `${path} ${height} ${JSON.stringify(at)}`)
      }
    }
    await phone.page.setViewportSize({ width, height: 850 })
    for (const path of ['', 'meteo', 'maison', 'travail', 'agenda', 'repas', 'courses', 'taches', 'reglages']) {
      await phone.go(path)
      await phone.page.waitForTimeout(100)
      assert.equal(await phone.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, path)
    }
    // Les réglages ramènent à la page d'où l'on vient, à l'accueil si on les ouvre directement.
    for (const [path, title] of [['agenda', 'Agenda'], ['courses', 'Courses'], ['taches', 'Tâches'], ['recettes', 'Repas']]) {
      await phone.go(path)
      await phone.page.getByRole('heading', { name: title, level: 1 }).waitFor()
      if (path === 'courses') await phone.page.screenshot({ path: `${shots}08-roue-dentee.png` })
      await phone.page.getByRole('link', { name: 'Réglages' }).click()
      await phone.page.getByRole('heading', { name: 'Réglages', level: 1 }).waitFor()
      if (path === 'courses') await phone.page.reload()
      await phone.button('Retour').click()
      await phone.page.getByRole('heading', { name: title, level: 1 }).waitFor()
      assert.equal(await phone.page.evaluate(() => location.hash), `#/${path}`)
    }
    // L'agenda retrouve aussi sa vue et sa date ; par le menu, il repart de la vue du jour.
    await phone.go('agenda')
    await phone.button('Mois').click()
    await phone.button('Mois suivant').click()
    const period = await phone.page.locator('.period b').innerText()
    await phone.page.getByRole('link', { name: 'Réglages' }).click()
    await phone.button('Retour').click()
    await phone.page.locator('.month').waitFor()
    assert.equal(await phone.page.locator('.period b').innerText(), period)
    await phone.go('courses')
    await phone.page.getByRole('heading', { name: 'Courses', level: 1 }).waitFor()
    await phone.go('agenda')
    await phone.page.locator('.days').waitFor()
    await phone.page.goto('about:blank')
    await phone.page.goto('http://localhost:5480/#/reglages')
    await phone.button('Retour').click()
    await phone.page.getByText('Bonjour Alix').waitFor()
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
