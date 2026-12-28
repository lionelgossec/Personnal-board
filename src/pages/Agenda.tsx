import { useState } from 'react'
import { addDays, addMonths, dayMonth, eventHour, eventsOn, longDay, monthName, monthOf, personName, shortDay, today, weekOf } from '../lib/calendar'
import { useKept } from '../lib/kept'
import { useHome } from '../lib/store'
import { EventRow, EventSheet, type EventDraft } from '../ui/Events'
import { Icon } from '../ui/Icon'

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
      <div className="chips" role="group" aria-label="Affichage">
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
            <DayButton key={d} day={d} label={shortDay(d)} />
          ))}
        </div>
      )}
      {view === 'Mois' && (
        <div className="card month">
          {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d, i) => <span key={i} className="meta" aria-hidden="true">{d}</span>)}
          {monthOf(day).map((d, i) => (d ? <DayButton key={d} day={d} /> : <span key={i} />))}
        </div>
      )}
      {view === 'Semaine' ? (
        <ul className="card rows week">
          {week.map((d) => (
            <li key={d}>
              <button className={d === now ? 'date now' : 'date'} aria-label={longDay(d)} onClick={() => { setDay(d); setView('Jour') }}>
                <span>{shortDay(d)}</span><strong>{Number(d.slice(8))}</strong>
              </button>
              <div>
                {eventsOn(events, d, holidays).map((e) => (
                  <button key={e.id} className="mini" disabled={!canEdit} onClick={() => setEditing({ ...e, day: d })}>
                    <b>{eventHour(e)}</b><span className="label">{e.title}</span><span className="meta">{personName(e.assignee_id, members)}</span>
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
      <button className="primary big" disabled={!online} onClick={() => setEditing({ title: '', starts_on: view === 'Semaine' && week.includes(now) ? now : day })}>
        Ajouter un rendez-vous
      </button>
      {editing && <EventSheet event={editing} onClose={() => setEditing(null)} />}
    </>
  )

  function DayButton({ day: d, label }: { day: string; label?: string }) {
    const busy = eventsOn(events, d, holidays).length
    return (
      <button className={d === now ? 'day now' : 'day'} aria-pressed={d === day} onClick={() => setDay(d)}
        aria-label={`${longDay(d)}${busy ? `, ${busy} rendez-vous` : ''}`}>
        {label && <span>{label}</span>}
        <strong>{Number(d.slice(8))}</strong>
        <i className={busy ? 'dot on' : 'dot'} />
      </button>
    )
  }
}
