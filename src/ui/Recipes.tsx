import { useState } from 'react'
import { callFunction } from '../lib/api'
import { firstOfNextMonth, longDay } from '../lib/calendar'
import { remember, remembered } from '../lib/device'
import {
  ASSISTANTS, askText, count, draftInfo, readRecipes, saveAssistant, savedAssistant,
  type Assistant, type Draft, type Planned,
} from '../lib/recipes'
import { useHome } from '../lib/store'
import { Icon } from './Icon'
import { RecipeSheet } from './Meals'
import { Sheet } from './Sheet'

export type Evening = Planned & { missing: boolean }

function Choices<T extends string | number>({ legend, options, value, onChange }: {
  legend: string; options: readonly T[]; value: T; onChange: (value: T) => void
}) {
  return (
    <fieldset>
      <legend>{legend}</legend>
      <div className="chips">
        {options.map((o) => <button type="button" key={o} aria-pressed={value === o} onClick={() => onChange(o)}>{o}</button>)}
      </div>
    </fieldset>
  )
}

/** Le dernier nombre choisi sur cet appareil ; au début, tout le foyer mange. */
function usePeople() {
  const { members } = useHome()
  const [people, setPeople] = useState(() => Number(remembered('convives')) || Math.min(Math.max(members.filter((m) => m.role !== 'kiosk').length, 1), 8))
  return [people, (next: number) => { remember('convives', String(next)); setPeople(next) }] as const
}
const PEOPLE = [1, 2, 3, 4, 5, 6, 7, 8] as const

/** Le premier choix : l'IA de la personne, avec un texte prêt à coller. */
export function AskSheet({ evenings: asked, onDrafts, onInner, onShop, onClose }: {
  evenings: Evening[]
  onDrafts: (drafts: Draft[]) => void
  onInner: () => void
  onShop?: () => void
  onClose: () => void
}) {
  const { meals, recipes, say } = useHome()
  // Les soirs demandés à l'ouverture : ils ne changent pas quand une recette arrive.
  const [evenings] = useState(asked)
  const [ai, setAi] = useState(savedAssistant)
  const [people, setPeople] = usePeople()
  const [text, setText] = useState(() => askText(evenings, people, ai))
  const [sent, setSent] = useState(false)
  const [answer, setAnswer] = useState('')
  const name = ai === 'Autre' ? 'ton IA' : ai
  const waiting = evenings.filter((e) => e.missing)
  // Les recettes envoyées par Claude arrivent d'elles-mêmes pendant que ce panneau est ouvert.
  const arrived = waiting.filter((e) => recipes.some((r) => r.id === meals.find((m) => m.day === e.day)?.recipe_id)).length

  function change(nextAi: Assistant, nextPeople: number) {
    setAi(nextAi)
    saveAssistant(nextAi)
    setPeople(nextPeople)
    setText(askText(evenings, nextPeople, nextAi))
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      say('La copie est bloquée : sélectionne le texte et copie-le')
      return
    }
    setSent(true)
    if (ASSISTANTS[ai]) window.open(ASSISTANTS[ai], '_blank', 'noopener')
  }

  function read() {
    const drafts = readRecipes(answer, waiting)
    if (drafts.length) onDrafts(drafts)
    else say('Je ne trouve pas de recette : colle la réponse entière, à partir de « REPAS »')
  }

  const link = ASSISTANTS[ai] && <a className="link" href={ASSISTANTS[ai]} target="_blank" rel="noreferrer">Ouvrir {ai}</a>
  return (
    <Sheet title={evenings.length > 1 ? 'Recettes et courses avec ton IA' : 'La recette avec ton IA'} onClose={onClose}>
      {!sent ? (
        <>
          <p>Mon Assistant prépare la question. {ai === 'Autre' ? 'Tu la colles dans ton IA' : `Tu la colles dans ${ai}`}, qui écrit {waiting.length > 1 ? 'les recettes' : 'la recette'}.</p>
          <button className="primary big" onClick={copy}>{ai === 'Autre' ? 'Copier le texte' : `Copier et ouvrir ${ai}`}</button>
          <details>
            <summary>{ai === 'Autre' ? 'Autre IA' : ai}, pour {people} {people > 1 ? 'personnes' : 'personne'} : changer</summary>
            <div className="more">
              <Choices legend="Quelle IA utilises-tu ?" options={Object.keys(ASSISTANTS) as Assistant[]} value={ai} onChange={(v) => change(v, people)} />
              <Choices legend="Pour combien de personnes ?" options={PEOPLE} value={people as (typeof PEOPLE)[number]} onChange={(v) => change(ai, v)} />
              <label>Texte à coller, modifiable<textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} /></label>
            </div>
          </details>
          <button className="quiet" onClick={onInner}>Laisser Mon Assistant écrire</button>
          {ai !== 'Claude' && <button className="quiet" onClick={() => setSent(true)}>J’ai déjà la réponse</button>}
          {onShop && <button className="quiet" onClick={onShop}>Continuer sans ces recettes</button>}
        </>
      ) : ai === 'Claude' ? (
        <>
          {arrived < waiting.length ? (
            <p>Texte copié. Colle-le dans Claude, ajuste avec lui, puis dis-lui OK. Il envoie les recettes ici, et tu choisiras les courses.</p>
          ) : <p>C’est arrivé : chaque repas a sa recette.</p>}
          {arrived > 0 && onShop && <button className="primary big" onClick={onShop}>Choisir les courses</button>}
          {arrived < waiting.length && link}
          {!arrived && <p className="hint">Il faut que Claude soit relié à Mon Assistant. L’adresse à lui donner est dans les Réglages.</p>}
        </>
      ) : (
        <>
          <p>Colle le texte dans {name}, puis copie sa réponse entière et colle-la ici.</p>
          {link}
          <label>Réponse de l’IA<textarea rows={8} value={answer} onChange={(e) => setAnswer(e.target.value)} /></label>
          <button className="primary big" disabled={!answer.trim()} onClick={read}>Lire les recettes</button>
        </>
      )}
      <button className="quiet" onClick={onClose}>Fermer</button>
    </Sheet>
  )
}

type Written = { full?: boolean; recipes?: { number: number; name: string; ingredients: string; instructions: string }[] }

/** Le second choix : l'IA de l'application, dans le plafond de l'assistant vocal. */
export function InnerSheet({ evenings, onDrafts, onClose }: {
  evenings: Evening[]; onDrafts: (drafts: Draft[]) => void; onClose: () => void
}) {
  const { say } = useHome()
  const waiting = evenings.filter((e) => e.missing)
  const [kept, setKept] = useState(() => new Set(waiting.map((e) => e.day)))
  const [people, setPeople] = usePeople()
  const [state, setState] = useState<'choose' | 'writing' | 'full'>('choose')
  const chosen = waiting.filter((e) => kept.has(e.day))

  async function write() {
    setState('writing')
    try {
      const { full, recipes = [] } = await callFunction<Written>('assistant', { meals: chosen.map((e) => e.name), people }, 65_000)
      if (full) return setState('full')
      const drafts = recipes.map(({ number, ...r }) => ({ ...r, id: crypto.randomUUID(), day: chosen[number - 1].day }))
        .filter((d, i, all) => all.findIndex((o) => o.day === d.day) === i)
      if (drafts.length) return onDrafts(drafts)
      say('Aucune recette pour ces repas')
    } catch (error) {
      say(error instanceof Error ? error.message : 'Réessaie dans un instant')
    }
    setState('choose')
  }

  if (state === 'full') {
    return (
      <Sheet title={`En pause jusqu’au ${firstOfNextMonth()}`} onClose={onClose}>
        <p>Le budget du mois est atteint pour l’écriture par Mon Assistant. D’ici là, passe par ton IA.</p>
        <button className="quiet" onClick={onClose}>Fermer</button>
      </Sheet>
    )
  }
  return (
    <Sheet title={state === 'writing' ? `J’écris ${count(chosen.length, 'recette')}…` : 'Recettes à écrire'} onClose={onClose} guard={state === 'writing'}>
      {state === 'writing' ? <p className="hint">Moins d’une minute. Rien n’est enregistré sans ton accord.</p> : (
        <>
          <ul className="card rows">
            {waiting.map((e) => (
              <li key={e.day}>
                <button className="row plainrow" aria-pressed={kept.has(e.day)} onClick={() => {
                  const next = new Set(kept)
                  if (!next.delete(e.day)) next.add(e.day)
                  setKept(next)
                }}>
                  <span className="box">{kept.has(e.day) && <Icon name="check" size={16} />}</span>
                  <span className="label">{e.name}<span className="due">{longDay(e.day)}</span></span>
                </button>
              </li>
            ))}
          </ul>
          <Choices legend="Pour combien de personnes ?" options={PEOPLE} value={people as (typeof PEOPLE)[number]} onChange={setPeople} />
          <button className="primary big" disabled={!chosen.length} onClick={write}>Écrire {count(chosen.length, 'recette')}</button>
          <p className="hint">Seuls les noms des repas partent chez OpenAI. Compté dans les 5 $ par mois.</p>
        </>
      )}
      <button className="quiet" onClick={onClose}>Annuler</button>
    </Sheet>
  )
}

/** Relire, corriger, puis garder. */
export function DraftsSheet({ drafts: first, onKept, onClose }: { drafts: Draft[]; onKept: () => void; onClose: () => void }) {
  const { keepRecipes } = useHome()
  const [drafts, setDrafts] = useState(first)
  const [open, setOpen] = useState<string | null>(null)
  const [editing, setEditing] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)

  if (editing) {
    return (
      <RecipeSheet recipe={null} draft={editing} onClose={() => setEditing(null)}
        onDraft={(fields) => setDrafts(drafts.map((d) => (d.id === editing.id ? { ...d, ...fields } : d)))} />
    )
  }
  return (
    <Sheet title="Ça te va ?" onClose={onClose} guard>
      {drafts.map((d) => (
        <div key={d.id} className="card proposal">
          <span className="kind">{draftInfo(d)}</span>
          <strong>{d.name}</strong>
          <span className="muted">{count(d.ingredients.split('\n').filter((l) => l.trim()).length, 'ingrédient')}</span>
          {open === d.id && <p className="lines">{d.ingredients}{d.instructions && `\n\n${d.instructions}`}</p>}
          <div>
            <button className="quiet" aria-expanded={open === d.id} onClick={() => setOpen(open === d.id ? null : d.id)}>{open === d.id ? 'Masquer' : 'Voir'}</button>
            <button className="quiet" onClick={() => setEditing(d)}>Corriger</button>
            <button className="quiet" onClick={() => {
              const rest = drafts.filter((o) => o.id !== d.id)
              if (rest.length) setDrafts(rest)
              else onClose()
            }}>Retirer</button>
          </div>
        </div>
      ))}
      <button className="primary big" disabled={saving} onClick={async () => {
        setSaving(true)
        if (await keepRecipes(drafts)) onKept()
        else setSaving(false)
      }}>Garder et choisir les courses</button>
      <button className="quiet" onClick={onClose}>Annuler</button>
    </Sheet>
  )
}
