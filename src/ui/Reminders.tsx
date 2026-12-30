import { useCallback, useEffect, useState } from 'react'
import { remember, remembered } from '../lib/device'
import { enablePush, pushState, type PushState } from '../lib/push'
import { chosen, toggleReminder } from '../lib/reminders'
import { useHome } from '../lib/store'

function usePush() {
  const { attempt } = useHome()
  const [state, setState] = useState<PushState>()
  const [busy, setBusy] = useState(false)
  const check = useCallback(() => void pushState().then(setState, console.error), [])
  useEffect(check, [check])
  const enable = async () => {
    setBusy(true)
    await attempt(enablePush)
    setBusy(false)
    check()
  }
  return { state, busy, enable }
}

const reasons: Partial<Record<PushState, string>> = {
  off: 'Les notifications sont coupées sur cet appareil : tu ne recevras pas ce rappel.',
  blocked: 'Les notifications sont bloquées sur cet appareil. Autorise « Mon Assistant » dans ses réglages pour recevoir ce rappel.',
  'install-first': 'Pour recevoir ce rappel, installe d’abord l’application : bouton Partager, puis « Sur l’écran d’accueil ».',
  unsupported: 'Cet appareil ne peut pas recevoir de rappel.',
}

/** Un ou plusieurs rappels, ou aucun. */
export function ReminderPicker<T extends string>({ legend, options, value, onChange }: {
  legend: string; options: [string, string][]; value: T; onChange: (value: T) => void
}) {
  return (
    <fieldset>
      <legend>{legend} <span className="meta">Un ou plusieurs</span></legend>
      <div className="chips">
        {options.map(([option, name]) => (
          <button type="button" key={option} aria-pressed={chosen(value).includes(option)}
            onClick={() => onChange(toggleReminder(value, option, options.map(([o]) => o)))}>{name}</button>
        ))}
      </div>
    </fieldset>
  )
}

/** Dans un formulaire : quand le rappel arrivera, et s'il peut arriver ici. */
export function ReminderHint({ children }: { children: string }) {
  const { me } = useHome()
  const { state, busy, enable } = usePush()
  const reason = me.role !== 'kiosk' && state && reasons[state]
  return (
    <>
      <p className="hint">{children}</p>
      {reason && (
        <div className="notice">
          <p>{reason}</p>
          {state === 'off' && <button type="button" className="primary" disabled={busy} onClick={enable}>Activer</button>}
        </div>
      )}
    </>
  )
}

/** Sur l'accueil, une seule fois : proposer les rappels sur cet appareil. */
export function ReminderCard() {
  const { me } = useHome()
  const { state, busy, enable } = usePush()
  const [later, setLater] = useState(() => remembered('rappels') === 'plus-tard')
  if (state !== 'off' || later || me.role === 'kiosk') return null
  return (
    <section className="notice">
      <h2>Recevoir les rappels ici ?</h2>
      <p>Les notifications sont coupées sur cet appareil. Les tâches et les rendez-vous ne préviendront pas.</p>
      <div className="choice">
        <button className="primary" disabled={busy} onClick={enable}>Activer</button>
        <button className="quiet" onClick={() => { remember('rappels', 'plus-tard'); setLater(true) }}>Plus tard</button>
      </div>
    </section>
  )
}
