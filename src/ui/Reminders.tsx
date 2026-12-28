import { useCallback, useEffect, useState } from 'react'
import { remember, remembered } from '../lib/device'
import { enablePush, pushState, type PushState } from '../lib/push'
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
