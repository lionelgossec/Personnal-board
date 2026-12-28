import { useState } from 'react'
import { addDays, longDay, today } from '../lib/calendar'
import { remember, remembered } from '../lib/device'
import { useKept } from '../lib/kept'
import { useHome } from '../lib/store'
import { dayLabel } from '../lib/tasks'
import type { WorkItem } from '../lib/types'
import { blankWork, inText, sortWork, suggest } from '../lib/work'
import { Icon } from '../ui/Icon'
import { WorkVoiceButton } from '../ui/Voice'
import { FocusSheet, WorkForm, WorkRow } from '../ui/Work'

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

type View = 'today' | 'later' | 'over'
const views: [View, string][] = [['today', 'Aujourd’hui'], ['later', 'À venir'], ['over', 'Fait']]

export function Work() {
  const { workItems, loaded, online } = useHome()
  const [view, setView] = useKept<View>('travail', 'today')
  const [openId, setOpenId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [focusId, setFocusId] = useState<string | null>(null)
  if (!loaded) return <p className="empty">{online ? 'Chargement…' : 'Ton travail reviendra avec le réseau.'}</p>
  const { day, deadlines, todo, later, over } = sortWork(workItems)
  const open = workItems.find((i) => i.id === openId)
  const focus = workItems.find((i) => i.id === focusId)
  const card = (title: string, items: WorkItem[], list: 'day' | 'later' | 'check' | 'deadline') => items.length > 0 && (
    <section className="card" key={title}>
      <h2>{title}</h2>
      <ul className="rows">{items.map((i) => <WorkRow key={i.id} item={i} list={list} onOpen={() => setOpenId(i.id)} />)}</ul>
    </section>
  )
  return (
    <>
      <div className="pair even">
        <button className="primary big" disabled={!online} onClick={() => setAdding(true)}>Ajouter</button>
        <WorkVoiceButton />
      </div>
      <Suggestion />
      <div className="chips" role="group" aria-label="Affichage">
        {views.map(([id, name]) => <button key={id} aria-pressed={view === id} onClick={() => setView(id)}>{name}</button>)}
      </div>
      {view === 'today' && (
        <>
          {card('Ma journée', day, 'day') || <p className="empty">{workItems.length ? 'Rien à heure fixe aujourd’hui.' : 'Commence par une date à tenir : un document à rendre, une réponse que tu attends.'}</p>}
          {card('Dates à tenir', deadlines, 'deadline')}
          {card('À faire', todo, 'check')}
        </>
      )}
      {view === 'later' && (later.length
        ? later.map((g) => card(g.day === addDays(today(), 1) ? dayLabel(g.day) : longDay(g.day), g.items, 'later'))
        : <p className="empty">Rien de prévu plus tard.</p>)}
      {view === 'over' && (over.length
        ? <ul className="card rows">{over.map((i) => <WorkRow key={i.id} item={i} list="over" onOpen={() => setOpenId(i.id)} />)}</ul>
        : <p className="empty">Rien de terminé ces deux dernières semaines.</p>)}
      <p className="hint">Ni les autres membres du foyer ni l’iPad ne voient cet onglet. Dans Claude, dis « Ajoute dans mon travail… ».</p>
      {open && <WorkForm key={open.id} item={open} start={open} onClose={() => setOpenId(null)} onFocus={() => { setOpenId(null); setFocusId(open.id) }} />}
      {adding && <WorkForm start={blankWork} onClose={() => setAdding(false)} />}
      {focus && <FocusSheet key={focus.id} item={focus} onClose={() => setFocusId(null)} />}
    </>
  )
}
