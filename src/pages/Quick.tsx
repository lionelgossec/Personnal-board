import { useEffect, useRef, useState } from 'react'
import { today } from '../lib/calendar'
import { itemKey } from '../lib/meals'
import { replaceHash } from '../lib/nav'
import { useHome } from '../lib/store'
import { selfId } from '../lib/tasks'
import { blankWork } from '../lib/work'
import { Dock } from '../ui/Dock'
import { EventSheet } from '../ui/Events'
import { Line } from '../ui/Field'
import { Icon, type IconName } from '../ui/Icon'
import { TaskSheet } from '../ui/Tasks'
import { VoiceSheet } from '../ui/Voice'
import { WorkForm } from '../ui/Work'

type Panel = { name: 'voice' } | { name: 'event' | 'work'; title: string } | { name: 'task'; id: string }

/**
 * Ouvert par une icône de l'écran d'accueil : écrire puis choisir où ranger, sans IA, ou parler et l'assistant range.
 * `talk` : le micro s'ouvre tout de suite.
 */
export function Quick({ talk }: { talk?: boolean }) {
  const { me, items, tasks, loaded, online, addTask, addItems, say } = useHome()
  const [text, setText] = useState('')
  const [panel, setPanel] = useState<Panel | null>(null)
  const [saving, setSaving] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const field = () => form.current?.querySelector('textarea')
  const title = text.trim()
  const owner = me.role === 'owner'

  useEffect(() => { if (!talk) field()?.focus({ preventScroll: true }) }, [talk])
  useEffect(() => {
    if (!talk) return
    if (online) setPanel({ name: 'voice' })
    // Rappuyer sur l'icône doit rouvrir le micro : l'adresse ne reste pas sur « parler ».
    replaceHash('#/ajouter')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [talk])

  function open(name: 'event' | 'work') {
    setText('')
    setPanel({ name, title })
  }

  /** Enregistre aussitôt. Sans texte, on commence par l'écrire. */
  async function save(add: () => Promise<unknown>) {
    if (!title) return field()?.focus()
    setSaving(true)
    if (await add()) setText('')
    setSaving(false)
  }

  const places: { name: string; info: string; icon: IconName; color: string; run: () => void }[] = [
    { name: 'Tâche', info: 'Dans la liste commune', icon: 'tasks', color: 'sage', run: () => save(async () => {
      const id = await addTask({ title, assignee_id: selfId(me) })
      if (id) say({ text: 'Tâche ajoutée', ...(me.role !== 'kiosk' && { action: { label: 'Compléter', run: () => setPanel({ name: 'task', id }) } }) })
      return id
    }) },
    { name: 'Rendez-vous', info: 'Dans l’agenda commun', icon: 'calendar', color: 'sky', run: () => open('event') },
    ...(owner ? [{ name: 'Travail', info: 'Visible par toi seul', icon: 'briefcase' as const, color: 'peach', run: () => open('work') }] : []),
    { name: 'Courses', info: 'Dans la liste de courses', icon: 'basket', color: '', run: () => save(async () => {
      const same = loaded && items.find((i) => !i.done_at && itemKey(i.label) === itemKey(title))
      if (same) {
        say(`${same.label} : déjà dans la liste`)
        return true
      }
      const saved = await addItems([{ label: title, quantity: '' }])
      if (saved) say('Ajouté aux courses')
      return saved
    }) },
  ]
  const close = () => setPanel(null)
  const task = panel?.name === 'task' && tasks.find((t) => t.id === panel.id)

  return (
    <>
      {/* Tout près du pouce, et toujours visible au-dessus du clavier. */}
      <Dock className="adding">
        <div className="tiles places" role="group" aria-label="Où le ranger ?">
          {places.map((p) => (
            <button key={p.name} className={`tile ${p.color}`} disabled={!online || saving} onClick={p.run}>
              <Icon name={p.icon} />
              <strong>{p.name}</strong>
              <span>{p.info}</span>
            </button>
          ))}
        </div>
        {/* La touche du clavier le referme, pour montrer où ranger. */}
        <form ref={form} className="bar" onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === field()) field()?.blur() }}>
          <Line aria-label="Quoi ajouter ?" placeholder="Écris ou parle" value={text} maxLength={120} autoComplete="off"
            enterKeyHint="done" disabled={!online} onValue={setText} />
          {title
            ? <button key="clear" type="button" className="icon" aria-label="Effacer" onClick={() => { setText(''); field()?.focus() }}><Icon name="close" size={20} /></button>
            : <button key="talk" type="button" className="icon mic" aria-label="Parler" disabled={!online} onClick={() => setPanel({ name: 'voice' })}><Icon name="mic" /></button>}
        </form>
      </Dock>
      {panel?.name === 'voice' && <VoiceSheet scope={owner ? 'both' : 'home'} onClose={close} />}
      {panel?.name === 'event' && <EventSheet event={{ title: panel.title, starts_on: today(), assignee_id: selfId(me) }} onClose={close} />}
      {panel?.name === 'work' && <WorkForm start={{ ...blankWork, title: panel.title }} onClose={close} />}
      {task && <TaskSheet task={task} onClose={close} />}
    </>
  )
}
