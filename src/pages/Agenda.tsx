import { useState } from 'react'
import { addDays, addMonths, dayMonth, eventHour, eventsOn, longDay, monthName, monthOf, shortDay, today, weekOf } from '../lib/calendar'
import { useKept } from '../lib/kept'
import { useHome } from '../lib/store'
import { Dock } from '../ui/Dock'
import { EventRow, EventSheet, type EventDraft } from '../ui/Events'
import { Icon } from '../ui/Icon'
import { Who } from '../ui/Who'

const views = ['Jour', 'Semaine', 'Mois'] as const

export function Agenda() {
  const { events, holidays, members, me, loaded, online } = useHome()
  const [view, setView] = useKept<(typeof views)[number]>('view', 'Jour')
  const [day, setDay] = useKept('day', today)
  const [editing, setEditing] = useState<EventDraft | null>(null)
  const now = today()
  const week = weekOf(day)
  const list = eventsOn(events, day, holidays)
  const canEdit = online && me.role !== 'kiosk'
  const move = (n: number) => setDay(view === 'Mois' ? addMonths(day, n) : addDays(day, 7 * n))
  const period = view === 'Mois' ? monthName(day) : `${dayMonth(week[0])} au ${dayMonth(week[6])}`

  if (!loaded) return <p className="empty">{online ? 'Chargement…' : 'L’agenda reviendra avec le réseau.'}</p>
  return (
    <>
      <div className="chips views" role="group" aria-label="Affichage">
        {views.map((v) => <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>{v}</button>)}
        {day !== now && <button className="ghost" onClick={() => setDay(now)}>Aujourd’hui</button>}
      </div>
      <div className="period">
        <button className="icon" aria-label={view === 'Mois' ? 'Mois précédent' : 'Semaine précédente'} onClick={() => move(-1)}><Icon name="back" /></button>
        <b aria-live="polite">{period}</b>
        <button className="icon" aria-label={view === 'Mois' ? 'Mois suivant' : 'Semaine suivante'} onClick={() => move(1)}><Icon name="forward" /></button>
      </div>

      {view === 'Jour' && (
        <div className="days">
          {week.map((d) => (
            <DayButton key={d} day={d} label={shortDay(d)} chosen={d === day} busy={eventsOn(events, d, holidays).length} onPick={setDay} />
          ))}
        </div>
      )}
      {view === 'Mois' && (
        <div className="card month">
          {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d, i) => <span key={i} className="meta" aria-hidden="true">{d}</span>)}
          {monthOf(day).map((d, i) => (d ? <DayButton key={d} day={d} chosen={d === day} busy={eventsOn(events, d, holidays).length} onPick={setDay} /> : <span key={i} />))}
        </div>
      )}
      {view === 'Semaine' ? (
        <ul className="card rows week">
          {week.map((d) => (
            <li key={d}>
              <button className={d === now ? 'date now' : 'date'} onClick={() => { setDay(d); setView('Jour') }}>
                <span className="unseen">{longDay(d)}</span>
                <span aria-hidden="true">{shortDay(d)}</span><strong aria-hidden="true">{Number(d.slice(8))}</strong>
              </button>
              <div>
                {eventsOn(events, d, holidays).map((e) => (
                  <button key={e.id} className="mini" disabled={!canEdit} onClick={() => setEditing({ ...e, day: d })}>
                    <b>{eventHour(e)}</b><span className="label">{e.title}</span><Who id={e.assignee_id} members={members} />
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <section className="card">
          <h2>{longDay(day)}</h2>
          {list.length
            ? <ul className="rows">{list.map((e) => <EventRow key={e.id} event={e} onEdit={(event) => setEditing({ ...event, day })} />)}</ul>
            : <p className="empty">Rien de prévu.</p>}
        </section>
      )}
      <Dock>
        <button className="primary big" disabled={!online} onClick={() => setEditing({ title: '', starts_on: view === 'Semaine' && week.includes(now) ? now : day })}>
          Ajouter un rendez-vous
        </button>
      </Dock>
      {editing && <EventSheet event={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function DayButton({ day, label, chosen, busy, onPick }: { day: string; label?: string; chosen: boolean; busy: number; onPick: (day: string) => void }) {
  return (
    <button className={day === today() ? 'day now' : 'day'} aria-pressed={chosen} onClick={() => onPick(day)}>
      <span className="unseen">{longDay(day)}{busy ? `, ${busy} rendez-vous` : ''}</span>
      {label && <span aria-hidden="true">{label}</span>}
      <strong aria-hidden="true">{Number(day.slice(8))}</strong>
      <i className={busy ? 'dot on' : 'dot'} />
    </button>
  )
}
