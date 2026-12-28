import { useCallback, useEffect, useRef, useState } from 'react'
import { describe, otherSide, type Proposal } from '../lib/assistant'
import { firstOfNextMonth } from '../lib/calendar'
import { understand, type Scope } from '../lib/dictation'
import { useHome } from '../lib/store'
import { EventSheet } from './Events'
import { Line } from './Field'
import { WorkForm } from './Work'
import { Icon } from './Icon'
import { Sheet } from './Sheet'

const LIMIT = 45_000

/** Dans l'onglet Travail, une seule barre : écrire puis compléter dans la fiche, ou parler. Ce qui est dicté y reste. */
export function WorkBar({ onAdd }: { onAdd: (title: string) => void }) {
  const { online } = useHome()
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const title = text.trim()
  return (
    <>
      <form className="bar" onSubmit={(e) => {
        e.preventDefault()
        if (!title) return
        setText('')
        onAdd(title)
      }}>
        <Line aria-label="Ajouter au travail" placeholder="Écris ou parle" value={text} maxLength={120} autoComplete="off"
          enterKeyHint="next" disabled={!online} onValue={setText} />
        {title
          ? <button key="add" className="primary" disabled={!online}>Ajouter</button>
          : <button key="talk" type="button" className="icon mic" aria-label="Parler" disabled={!online} onClick={() => setOpen(true)}><Icon name="mic" /></button>}
      </form>
      {open && <VoiceSheet scope="work" onClose={() => setOpen(false)} />}
    </>
  )
}

export function VoiceButton() {
  const { online } = useHome()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button className="voice" disabled={!online} onClick={() => setOpen(true)}>
        <span className="mic"><Icon name="mic" size={26} /></span>
        <span><strong>Appuie et parle</strong>Un rendez-vous, une course, une tâche</span>
      </button>
      {open && <VoiceSheet onClose={() => setOpen(false)} />}
    </>
  )
}

const examples: Record<Scope, string> = {
  home: '« Coiffeur jeudi à 17 heures, et ajoute du lait »',
  work: '« Rapport à rendre vendredi, préviens-moi la veille »',
  both: '« Coiffeur jeudi à 17 heures, et au boulot, rapport à rendre vendredi »',
}

type Step =
  | { name: 'listening' | 'thinking' | 'full' }
  | { name: 'problem'; text: string }
  | { name: 'proposal'; said: string }

function micProblem(error: unknown) {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError') return 'Le micro est bloqué. Autorise-le pour « Mon Assistant » dans les réglages du téléphone, puis réessaie.'
  if (name === 'NotFoundError') return 'Aucun micro trouvé sur cet appareil.'
  return 'Le micro ne démarre pas. Ferme les autres applications qui l’utilisent, puis réessaie.'
}

export function VoiceSheet({ scope = 'home', onClose }: { scope?: Scope; onClose: () => void }) {
  const { me, members, addEvent, addTask, addItems, addWork, say } = useHome()
  const [step, setStep] = useState<Step>({ name: 'listening' })
  const [ready, setReady] = useState(false)
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [fixing, setFixing] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const recorder = useRef<MediaRecorder | null>(null)
  /** Change à chaque essai : une réponse arrivée après une fermeture est ignorée. */
  const attempt = useRef(0)

  const release = useCallback(() => {
    attempt.current++
    recorder.current?.stream.getTracks().forEach((t) => t.stop())
    recorder.current = null
  }, [])

  const listen = useCallback(async () => {
    release()
    const mine = attempt.current
    setReady(false)
    setStep({ name: 'listening' })
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (error) {
      if (mine === attempt.current) setStep({ name: 'problem', text: micProblem(error) })
      return
    }
    if (mine !== attempt.current) return stream.getTracks().forEach((t) => t.stop())
    const chunks: Blob[] = []
    const mimeType = ['audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t))
    const rec = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32_000 })
    recorder.current = rec
    const timer = setTimeout(() => rec.state === 'recording' && rec.stop(), LIMIT)
    rec.ondataavailable = (e) => chunks.push(e.data)
    rec.onstop = async () => {
      clearTimeout(timer)
      stream.getTracks().forEach((t) => t.stop())
      if (mine !== attempt.current) return
      setStep({ name: 'thinking' })
      try {
        const answer = await understand(new Blob(chunks, { type: rec.mimeType }), me, members, scope)
        if (mine !== attempt.current) return
        if (answer.full) setStep({ name: 'full' })
        else if (!answer.proposals.length) {
          setStep({ name: 'problem', text: answer.said ? `J’ai entendu « ${answer.said} », mais rien à ajouter.` : 'Je n’ai rien entendu.' })
        } else {
          setProposals(answer.proposals)
          setStep({ name: 'proposal', said: answer.said })
        }
      } catch (error) {
        if (mine === attempt.current) setStep({ name: 'problem', text: error instanceof Error ? error.message : 'Réessaie dans un instant' })
      }
    }
    rec.start()
    setReady(true)
    // Les membres ne changent pas pendant une dictée.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [release])

  useEffect(() => {
    void listen()
    return release
  }, [listen, release])

  async function accept() {
    setSaving(true)
    const failed: Proposal[] = []
    for (const p of proposals) {
      const saved = p.kind === 'work' ? await addWork(p.work) : p.kind === 'event' ? await addEvent(p.event) : p.kind === 'task' ? await addTask(p.task) : await addItems(p.items)
      if (!saved) failed.push(p)
    }
    setSaving(false)
    // Ce qui n'est pas enregistré reste affiché, pour réessayer sans redicter.
    if (failed.length) return setProposals(failed)
    say('C’est ajouté')
    onClose()
  }

  function remove(index: number) {
    const rest = proposals.filter((_, i) => i !== index)
    if (rest.length) setProposals(rest)
    else onClose()
  }

  const fixed = fixing === null ? null : proposals[fixing]
  const title = {
    listening: ready ? 'Je t’écoute…' : 'J’ouvre le micro…', thinking: 'Je prépare…', full: `En pause jusqu’au ${firstOfNextMonth()}`,
    problem: 'Je n’ai pas pu t’aider', proposal: 'Je peux ajouter :',
  }[step.name]

  return (
    <Sheet title={title} onClose={onClose} guard={step.name === 'proposal' || step.name === 'thinking' || (step.name === 'listening' && ready)}>
      {step.name === 'listening' && (
        <>
          <p><b>Ne dicte pas d’information de santé : ta voix est traitée par OpenAI.</b></p>
          {scope !== 'home' && <p><b>Évite aussi ce qui est confidentiel pour ton entreprise.</b></p>}
          <p className="hint">Par exemple {examples[scope]}.</p>
          <button className="primary big talk" disabled={!ready} onClick={() => recorder.current?.stop()}>
            <Icon name="mic" /> J’ai fini
          </button>
        </>
      )}
      {step.name === 'thinking' && <p className="hint" role="status">Quelques secondes…</p>}
      {step.name === 'full' && <p>Le budget du mois est atteint pour l’assistant vocal. D’ici là, tu peux toujours tout ajouter à la main.</p>}
      {step.name === 'problem' && <p role="alert">{step.text}</p>}
      {step.name === 'proposal' && (
        <>
          <p className="hint">« {step.said} »</p>
          {proposals.map((p, i) => {
            const text = describe(p, members)
            return (
              <div key={i} className="card proposal">
                <span className="kind">{scope === 'both' && p.kind === 'work' ? `Travail · ${text.kind}` : text.kind}</span>
                <strong>{text.title}</strong>
                <span className="muted">{text.info}</span>
                <div>
                  {(p.kind === 'event' || p.kind === 'work') && <button className="quiet" onClick={() => setFixing(i)}>Corriger</button>}
                  {scope === 'both' && p.kind !== 'shopping' && (
                    <button className="quiet" onClick={() => setProposals(proposals.map((q, n) => (n === i ? otherSide(q, me) : q)))}>
                      {p.kind === 'work' ? 'Sortir du travail' : 'Mettre au travail'}
                    </button>
                  )}
                  <button className="quiet" onClick={() => remove(i)}>Retirer</button>
                </div>
              </div>
            )
          })}
          <button className="primary big" disabled={saving} onClick={accept}>Valider</button>
        </>
      )}
      {(step.name === 'proposal' || step.name === 'problem') && (
        <button className="soft" disabled={saving} onClick={listen}>Redire</button>
      )}
      <button className="quiet" onClick={onClose}>{step.name === 'full' ? 'Fermer' : 'Annuler'}</button>
      {fixed?.kind === 'work' && (
        <WorkForm start={fixed.work} onClose={() => setFixing(null)}
          onSave={(next) => setProposals(proposals.map((p, i) => (i === fixing ? { kind: 'work', work: next } : p)))} />
      )}
      {fixed?.kind === 'event' && (
        <EventSheet event={fixed.event} onClose={() => setFixing(null)}
          onSave={(event) => setProposals(proposals.map((p, i) => (i === fixing ? { kind: 'event', event } : p)))} />
      )}
    </Sheet>
  )
}
