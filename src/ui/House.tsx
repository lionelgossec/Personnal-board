import { useState } from 'react'
import { canBeTask, categories, categoryName, dueText, houseInfo, isFinished, logsOf, longDate, progresses, rhythmName, rhythms } from '../lib/house'
import { useHome, type HouseFields } from '../lib/store'
import { assigneeName, dayLabel, localDay } from '../lib/tasks'
import type { HomeCategory, HomeItem } from '../lib/types'
import { previous } from '../lib/undo'
import { PersonPicker } from './PersonPicker'
import { ReminderHint } from './Reminders'
import { Sheet } from './Sheet'
import { Who } from './Who'

const isLate = (item: HomeItem) => !!item.due_on && item.due_on < localDay()

/** Une échéance de la maison, affichée parmi les tâches. */
export function HouseTaskRow({ item }: { item: HomeItem }) {
  const { members } = useHome()
  const [open, setOpen] = useState(false)
  return (
    <li>
      <HouseTick item={item} />
      <button className="row" onClick={() => setOpen(true)}>
        <span className="label">
          {item.title}
          <span className={isLate(item) ? 'due late' : 'due'}>{dueText(item.due_on!)}, Maison</span>
        </span>
        <Who id={item.assignee_id} members={members} />
      </button>
      {open && <HouseSheet item={item} onClose={() => setOpen(false)} />}
    </li>
  )
}

function HouseTick({ item }: { item: HomeItem }) {
  const { online, completeHouse } = useHome()
  return (
    <button className="tick" disabled={!online} aria-label={`Fait : ${item.title}`} onClick={() => completeHouse(item, '', item.category === 'works' && !item.every_months)}>
      <span className="box" />
    </button>
  )
}

export function HouseRow({ item, onOpen }: { item: HomeItem; onOpen: () => void }) {
  const { homeLogs, me } = useHome()
  // Clore un chantier change sa fiche : l'accès Foyer ne le peut pas.
  const tick = item.due_on || !(isFinished(item, homeLogs) || item.category === 'equipment' || (item.category === 'works' && me.role === 'kiosk'))
  return (
    <li>
      {tick && <HouseTick item={item} />}
      <button className="row" onClick={onOpen}>
        <span className="label">
          {item.title}
          <span className={isLate(item) ? 'due late' : 'due'}>{houseInfo(item, homeLogs)}</span>
        </span>
        <span className="who">{categoryName[item.category]}</span>
      </button>
    </li>
  )
}

const examples: Record<HomeCategory, [string, string]> = {
  upkeep: ['Changer le filtre de la VMC', 'Filtre lavé'],
  pool: ['Contrôler l’eau', 'pH 7,2, chlore ajouté'],
  garden: ['Tailler la haie', 'Taillée côté rue'],
  works: ['Repeindre la chambre', 'Devis reçu'],
  equipment: ['Lave-vaisselle', 'Joint changé'],
}

/** La fiche : ce qui est prévu, ce qui a été fait. */
export function HouseSheet({ item, onClose }: { item: HomeItem; onClose: () => void }) {
  const { homeLogs, members, me, online, completeHouse } = useHome()
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState('')
  if (editing) return <HouseForm item={item} onClose={onClose} />
  const logs = logsOf(item, homeLogs)
  const facts: [string, string][] = [['Pour', assigneeName(item, members)]]
  if (item.due_on) facts.push(['Prochaine fois', dayLabel(item.due_on)], ['Ça revient', rhythmName(item.every_months)])
  if (item.category === 'works') facts.push(['Où ça en est', progresses.find(([p]) => p === item.progress)![1]])
  if (item.warranty_until) facts.push(['Garantie', `jusqu’au ${longDate(item.warranty_until)}`])
  return (
    <Sheet title={item.title} onClose={onClose}>
      <div className="card">
        <dl className="facts">
          <div><dt>Rubrique</dt><dd>{categoryName[item.category]}</dd></div>
          {facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
        </dl>
        {item.notes && <p className="lines">{item.notes}</p>}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); onClose(); void completeHouse(item, note.trim()) }}>
        <label>Ce qui a été fait (facultatif)
          <input value={note} maxLength={300} autoComplete="off" placeholder={`Par exemple ${examples[item.category][1]}`} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button className="primary big" disabled={!online}>C’est fait aujourd’hui</button>
      </form>
      <section>
        <h3>Historique</h3>
        {logs.length ? (
          <ul className="card rows history">
            {logs.map((l) => <li key={l.id}><span className="label">{longDate(l.done_on)}{l.note && <span className="due">{l.note}</span>}</span></li>)}
          </ul>
        ) : <p className="empty">Encore rien. Chaque « C’est fait » s’ajoute ici.</p>}
      </section>
      {me.role !== 'kiosk' && online && <button className="soft" onClick={() => setEditing(true)}>Modifier</button>}
      <button className="quiet" onClick={onClose}>Fermer</button>
    </Sheet>
  )
}

export function HouseForm({ item, category = 'upkeep', onClose }: { item?: HomeItem; category?: HomeCategory; onClose: () => void }) {
  const { addHouse, patchHouse, houseToTask, homeLogs, online, say } = useHome()
  const [form, setForm] = useState<HouseFields>({
    category: item?.category ?? category, title: item?.title ?? '', notes: item?.notes ?? '',
    assignee_id: item?.assignee_id ?? null, due_on: item?.due_on ?? null, every_months: item?.every_months ?? null,
    progress: item?.progress ?? 'idea', warranty_until: item?.warranty_until ?? null,
  })
  const set = (change: Partial<HouseFields>) => setForm((f) => ({ ...f, ...change }))

  async function save() {
    const next: HouseFields = {
      ...form,
      title: form.title.trim(),
      every_months: form.due_on ? form.every_months : null,
      progress: form.category === 'works' ? form.progress : 'idea',
      warranty_until: form.category === 'equipment' ? form.warranty_until : null,
    }
    onClose()
    if (!item) {
      if (await addHouse(next)) say('Ajouté à la maison')
      return
    }
    // On n'envoie que ce qui a changé, pour ne pas écraser une modification faite ailleurs.
    const patch = Object.fromEntries(Object.entries(next).filter(([key, value]) => value !== item[key as keyof HouseFields]))
    if (Object.keys(patch).length && await patchHouse(item.id, patch)) {
      say({ text: 'Fiche modifiée', action: { label: 'Annuler', run: () => void patchHouse(item.id, previous(item as Partial<HouseFields>, patch)) } })
    }
  }

  return (
    <Sheet title={item ? 'Modifier la fiche' : 'Ajouter à la maison'} onClose={onClose} typing={!item}>
      <form onSubmit={(e) => { e.preventDefault(); void save() }}>
        <label>Nom<input value={form.title} maxLength={120} required pattern=".*\S.*" autoComplete="off" placeholder={`Par exemple ${examples[form.category][0]}`} onChange={(e) => set({ title: e.target.value })} /></label>
        <Choice legend="Rubrique" options={categories} value={form.category} onChange={(c) => set({ category: c })} />
        {form.category === 'works' && <Choice legend="Où ça en est" options={progresses} value={form.progress} onChange={(progress) => set({ progress })} />}
        {form.category === 'equipment' && (
          <label>Garantie jusqu’au (facultatif)<input type="date" value={form.warranty_until ?? ''} onChange={(e) => set({ warranty_until: e.target.value || null })} /></label>
        )}
        <label>Prochaine échéance (facultatif)<input type="date" value={form.due_on ?? ''} onChange={(e) => set({ due_on: e.target.value || null })} /></label>
        {form.due_on && (
          <>
            <Choice legend="Ça revient" options={rhythms} value={form.every_months} onChange={(every_months) => set({ every_months })} />
            <ReminderHint>Ce jour-là, dans les tâches, avec un rappel à 8 h.</ReminderHint>
          </>
        )}
        <PersonPicker value={form.assignee_id} onChange={(assignee_id) => set({ assignee_id })} />
        <label>Notes (facultatif)<textarea rows={3} maxLength={2000} value={form.notes} placeholder="Modèle, artisan, produit utilisé…" onChange={(e) => set({ notes: e.target.value })} /></label>
        <p className="hint">Visible par tout le foyer. N’écris ni mot de passe ni donnée bancaire.</p>
        <button className="primary big" disabled={!online}>Enregistrer</button>
        {item && canBeTask(item, homeLogs) && (
          <button type="button" className="soft" disabled={!online} onClick={() => { onClose(); void houseToTask(item) }}>Remettre dans les tâches</button>
        )}
        {item && (
          <button type="button" className="danger" onClick={async () => {
            onClose()
            if (await patchHouse(item.id, { deleted_at: new Date().toISOString() })) say('Fiche mise à la corbeille')
          }}>Supprimer</button>
        )}
        <button type="button" className="quiet" onClick={onClose}>Annuler</button>
      </form>
    </Sheet>
  )
}

export function Choice<T>({ legend, options, value, onChange }: { legend: string; options: [T, string][]; value: T; onChange: (value: T) => void }) {
  return (
    <fieldset>
      <legend>{legend}</legend>
      <div className="chips">
        {options.map(([option, name]) => (
          <button type="button" key={name} aria-pressed={value === option} onClick={() => onChange(option)}>{name}</button>
        ))}
      </div>
    </fieldset>
  )
}
