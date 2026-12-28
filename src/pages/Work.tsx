import { useState } from 'react'
import { addDays, longDay, today } from '../lib/calendar'
import { remember, remembered } from '../lib/device'
import { useHome } from '../lib/store'
import type { WorkItem } from '../lib/types'
import { blankWork, inText, sortWork, suggest, type WorkFields } from '../lib/work'
import { Dock } from '../ui/Dock'
import { FocusSheet, FocusTile, useFocus } from '../ui/Focus'
import { Icon } from '../ui/Icon'
import { WorkVoiceButton } from '../ui/Voice'
import { TileHead, WorkForm, WorkRow } from '../ui/Work'

/** Une proposition à la fois. Un refus est retenu sur l'appareil. */
function Suggestion() {
  const { workItems, events, holidays, me, online, addWork, toggleWork, say } = useHome()
  const [refused, setRefused] = useState(() => (remembered('travail-refus') ?? '').split(' ').filter(Boolean))
  const mine = events.filter((e) => !e.assignee_id || e.assignee_id === me.id)
  const idea = suggest(workItems, mine, holidays, refused)
  if (!idea || !online) return null
  const { item } = idea
  const refuse = () => {
    const next = [...refused, idea.key].slice(-50)
    remember('travail-refus', next.join(' '))
    setRefused(next)
  }
  const tomorrow = addDays(today(), 1)
  return (
    <section className="suggestion" aria-label="Proposition de l’assistant">
      <Icon name="bulb" />
      {idea.kind === 'focus' ? (
        <>
          <p>« {item.title} » est à rendre {inText(item.due_on!)} et tu n’as pas prévu de temps pour le faire. {idea.day === tomorrow ? 'Demain' : longDay(idea.day)}, tu es libre de {idea.start} à {idea.end}.</p>
          <div className="choice">
            <button className="primary" onClick={async () => {
              if (await addWork({ ...blankWork, kind: 'focus', title: item.title, due_on: idea.day, start_time: idea.start, target_id: item.id })) say('Temps de concentration réservé')
            }}>Réserver ce temps</button>
            <button className="quiet" onClick={refuse}>Non merci</button>
          </div>
        </>
      ) : (
        <>
          <p>La réponse « {item.title} » était attendue {item.due_on === addDays(today(), -1) ? 'hier' : inText(item.due_on!)}. Tu veux un rappel pour relancer demain à 9:00 ?</p>
          <div className="choice">
            <button className="primary" onClick={async () => {
              if (!await addWork({ ...blankWork, kind: 'reminder', title: `Relancer : ${item.title}`.slice(0, 120), due_on: tomorrow, start_time: '09:00' })) return
              refuse()
              say('Rappel ajouté pour demain à 9:00')
            }}>Me le rappeler</button>
            <button className="quiet" onClick={() => toggleWork(item)}>C’est reçu</button>
            <button className="icon" aria-label="Fermer cette proposition" onClick={refuse}><Icon name="close" size={20} /></button>
          </div>
        </>
      )}
    </section>
  )
}

/** Les premières lignes, puis le reste à la demande. */
function Tile({ title, label, items, limit, empty, onOpen, onAdd }: { title: string; label: string; onAdd: () => void; items: WorkItem[]; limit: number; empty: string; onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false)
  const shown = all ? items : items.slice(0, limit)
  return (
    <section className="card">
      <TileHead title={title} label={label} onAdd={onAdd} />
      {items.length === 0 && <p className="empty">{empty}</p>}
      {shown.length > 0 && <ul className="rows">{shown.map((i) => <WorkRow key={i.id} item={i} onOpen={() => onOpen(i.id)} />)}</ul>}
      {items.length > limit && <button className="quiet" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Voir moins' : `Voir les ${items.length} éléments`}</button>}
    </section>
  )
}

export function Work() {
  const { workItems, loaded, online } = useHome()
  const timer = useFocus()
  const [openId, setOpenId] = useState<string | null>(null)
  const [panel, setPanel] = useState<WorkFields | 'focus' | null>(null)
  if (!loaded) return <p className="empty">{online ? 'Chargement…' : 'Ton travail reviendra avec le réseau.'}</p>
  const now = new Date().toTimeString().slice(0, 5)
  const { focus, meetings, todo, over } = sortWork(workItems, today(), now)
  const open = workItems.find((i) => i.id === openId)
  const close = () => setPanel(null)
  return (
    <>
      <Dock>
        <div className="pair even">
          <button className="primary big" disabled={!online} onClick={() => setPanel(blankWork)}>Ajouter</button>
          <WorkVoiceButton />
        </div>
      </Dock>
      <FocusTile focus={timer} onOpen={() => setPanel('focus')} onAdd={() => setPanel({ ...blankWork, kind: 'focus', due_on: today(), start_time: '09:00' })}>
        {focus.length > 0 && <ul className="rows" aria-label="Concentrations prévues">{focus.slice(0, 3).map((i) => <WorkRow key={i.id} item={i} onOpen={() => setOpenId(i.id)} />)}</ul>}
      </FocusTile>
      <Tile title="Prochaines réunions" label="Ajouter une réunion" onAdd={() => setPanel({ ...blankWork, kind: 'meeting' })} items={meetings} limit={3} empty="Aucune réunion prévue." onOpen={setOpenId} />
      <Tile title="Tâches et rendus" label="Ajouter une tâche ou un rendu" onAdd={() => setPanel(blankWork)} items={todo} limit={6} empty="Rien à faire ni à rendre." onOpen={setOpenId} />
      <Suggestion />
      {over.length > 0 && (
        <details>
          <summary>Terminé depuis 14 jours ({over.length})</summary>
          <ul className="card rows">{over.map((i) => <WorkRow key={i.id} item={i} onOpen={() => setOpenId(i.id)} />)}</ul>
        </details>
      )}
      <p className="hint">Ni les autres membres du foyer ni l’iPad ne voient cet onglet. Dans Claude, dis « Ajoute dans mon travail… ».</p>
      {open && <WorkForm key={open.id} item={open} start={open} onClose={() => setOpenId(null)} onFocus={() => {
        setOpenId(null)
        timer.start(open.minutes * 60_000, open.id)
        setPanel('focus')
      }} />}
      {panel && panel !== 'focus' && <WorkForm start={panel} onClose={close} />}
      {panel === 'focus' && <FocusSheet focus={timer} onClose={close} />}
    </>
  )
}
