import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { remember, remembered, useAwake } from '../lib/device'
import { useHome } from '../lib/store'
import { duration, durations, quietMinutes, workInfo } from '../lib/work'
import { Sheet } from './Sheet'
import { TileHead } from './Work'

type Running = { end: number; item: string | null }

/** Retenu sur l'appareil, sans le nom : le temps continue si l'application se ferme. */
function read(): Running | null {
  try {
    return JSON.parse(remembered('concentration') ?? 'null')
  } catch {
    return null
  }
}

export function useFocus() {
  const [running, setRunning] = useState(read)
  const keep = (next: Running | null) => {
    remember('concentration', next && JSON.stringify(next))
    setRunning(next)
  }
  return {
    running,
    start: (ms: number, item: string | null) => keep({ end: Date.now() + ms, item }),
    stop: () => keep(null),
  }
}
export type Focus = ReturnType<typeof useFocus>

const clock = (seconds: number) => {
  const pad = (n: number) => String(n).padStart(2, '0')
  const hours = Math.floor(seconds / 3600)
  return `${hours ? `${hours}:` : ''}${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`
}

function useNow(running: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [running])
  return now
}

/** Choisir une durée lance tout de suite. `children` : les temps déjà prévus. */
export function FocusTile({ focus: { running, start }, onOpen, onAdd, children }: { focus: Focus; onOpen: () => void; onAdd: () => void; children?: ReactNode }) {
  const { workItems } = useHome()
  const left = Math.max(0, (running?.end ?? 0) - useNow(running !== null))
  const item = workItems.find((i) => i.id === running?.item)
  return (
    <section className="card">
      <TileHead title="Concentration" label="Prévoir une concentration" onAdd={onAdd} />
      {left > 0 ? (
        <button className="primary big" onClick={onOpen}>{item?.title ?? 'En cours'}, encore {clock(Math.ceil(left / 1000))}</button>
      ) : (
        <div className="lengths" role="group" aria-label="Lancer une concentration">
          {durations.map((n) => <button key={n} style={{ '--part': `${n / 1.2}%` } as CSSProperties} onClick={() => { start(n * 60_000, null); onOpen() }}>{duration(n)}</button>)}
        </div>
      )}
      {children}
    </section>
  )
}

/** Le grand minuteur suit l'heure de fin : il reste juste même si le téléphone s'est endormi. */
export function FocusSheet({ focus: { running, start, stop }, onClose }: { focus: Focus; onClose: () => void }) {
  const { workItems, online, toggleWork } = useHome()
  const awake = useAwake()
  /** Ce qui est lancé, gardé pendant une pause. */
  const [item] = useState(running?.item ?? null)
  const [paused, setPaused] = useState<number | null>(null)
  const now = useNow(running !== null)
  const left = Math.max(0, paused ?? (running?.end ?? 0) - now)
  const over = left === 0
  const rang = useRef(false)
  const subject = workItems.find((i) => i.id === item)

  useEffect(() => {
    if (!over || rang.current) return
    rang.current = true
    navigator.vibrate?.([300, 150, 300])
  }, [over])

  const minutes = Math.ceil(left / 60_000)
  const quiet = quietMinutes(minutes)
  const end = () => { stop(); onClose() }
  return (
    <Sheet title={over ? 'C’est fini, bravo' : 'Concentration'} onClose={over || paused !== null ? end : onClose} guard={paused !== null}>
      <div className="timer">
        {subject && <><strong>{subject.title}</strong><span className="hint">{workInfo(subject, workItems)}</span></>}
        <span className="left" role="timer">{clock(Math.ceil(left / 1000))}</span>
      </div>
      {!over && (
        <button className="soft" onClick={() => {
          if (paused === null) { setPaused(left); stop() }
          else { start(paused, item); setPaused(null) }
        }}>{paused === null ? 'Pause' : 'Reprendre'}</button>
      )}
      {subject
        ? <button className="primary big" disabled={!online} onClick={() => { end(); void toggleWork(subject) }}>J’ai fini</button>
        : <button className="primary big" onClick={end}>{over ? 'Fermer' : 'Arrêter'}</button>}
      {subject && <button className="quiet" onClick={end}>{over ? 'Pas encore terminé' : 'Arrêter sans terminer'}</button>}
      {!over && <p className="hint">Pour tout couper : ouvre le volet du haut, touche Modes, puis Ne pas déranger, et choisis {duration(quiet)}{quiet - minutes >= 15 && ' (le volet va d’heure en heure au-delà d’une heure), puis coupe-le à la fin'}. {awake && 'L’écran reste allumé.'}</p>}
    </Sheet>
  )
}
