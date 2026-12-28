import { useEffect, useState } from 'react'
import { answerClaude, claudeRequest } from '../lib/claude'
import { useHome } from '../lib/store'

/** Écran d'accord ouvert par Claude au moment de connecter Mon Assistant. */
export function ClaudeConsent({ id }: { id: string }) {
  const { me } = useHome()
  const [state, setState] = useState<'loading' | 'asking' | 'leaving'>('loading')
  const [error, setError] = useState('')
  const kiosk = me.role === 'kiosk'
  const what = me.role === 'owner' ? 'des rendez-vous, des tâches, des courses et des éléments de travail' : 'des rendez-vous, des tâches et des courses'

  useEffect(() => {
    if (kiosk) return
    claudeRequest(id).then((request) => setState(request ? 'asking' : 'leaving'), (e: Error) => setError(e.message))
  }, [id, kiosk])

  const answer = (accepted: boolean) => {
    setState('leaving')
    answerClaude(id, accepted).catch((e: Error) => setError(e.message))
  }

  return (
    <main className="login">
      <h1>Connecter Claude</h1>
      <section className="card">
        {kiosk ? <p>Cet appareil partagé ne peut pas connecter Claude. Utilise ton téléphone.</p>
          : error ? <p className="error" role="alert">{error}</p>
          : state !== 'asking' ? <p className="empty">{state === 'loading' ? 'Chargement…' : 'Retour vers Claude…'}</p>
          : (
            <>
              <p><b>Claude pourra ajouter</b> {what} au nom de {me.display_name}.</p>
              <p>Il ne pourra ni lire, ni modifier, ni supprimer ce qui est dans Mon Assistant.</p>
              <button className="primary big" onClick={() => answer(true)}>Autoriser</button>
              <button className="quiet" onClick={() => answer(false)}>Refuser</button>
            </>
          )}
      </section>
      {(kiosk || error) && <a href="./">Ouvrir Mon Assistant</a>}
    </main>
  )
}
