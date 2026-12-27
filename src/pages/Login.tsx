import { useState, type FormEvent } from 'react'
import { callFunction, supabase } from '../lib/api'
import { isApple, isInstalled } from '../lib/push'
import type { Role } from '../lib/types'

type Invitation = { display_name: string; role: Role }

export function Login() {
  const [mode, setMode] = useState<'account' | 'code'>('account')
  const [code, setCode] = useState('')
  const [invitation, setInvitation] = useState<Invitation | null>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = (action: () => Promise<void>) => async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Erreur inconnue')
    } finally {
      setBusy(false)
    }
  }

  async function signIn(credentials: { email: string; password: string }) {
    const { error } = await supabase.auth.signInWithPassword(credentials)
    if (!error) return
    if (error.code === 'invalid_credentials') throw new Error('Adresse ou mot de passe incorrect')
    if (error.status === 429) throw new Error('Trop d’essais : patiente quelques minutes')
    throw new Error('Connexion impossible : vérifie le réseau et réessaie')
  }

  const accept = async () =>
    signIn(await callFunction('invitation', { action: 'accept', code, email, password }))

  const switchTo = (next: typeof mode) => {
    setMode(next)
    setInvitation(null)
    setError('')
  }

  return (
    <main className="login">
      <h1>Mon Assistant</h1>
      {isApple && !isInstalled() && (
        <p className="notice">Commence par l’installer : bouton Partager, puis « Sur l’écran d’accueil ».
          Connecte-toi ensuite depuis la nouvelle icône.</p>
      )}

      {mode === 'account' && (
        <form className="card" onSubmit={submit(() => signIn({ email, password }))}>
          <label>Adresse e-mail<input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label>Mot de passe<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary big" disabled={busy}>Se connecter</button>
          <button type="button" className="quiet" onClick={() => switchTo('code')}>J’ai un code d’invitation</button>
        </form>
      )}

      {mode === 'code' && !invitation && (
        <form className="card" onSubmit={submit(async () => setInvitation(await callFunction('invitation', { action: 'peek', code })))}>
          <label>Code d’invitation<input className="code" placeholder="ABCDE-12345" autoCapitalize="characters" autoComplete="off" autoCorrect="off"
            spellCheck={false} required value={code} onChange={(e) => setCode(e.target.value)} /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary big" disabled={busy}>Continuer</button>
          <button type="button" className="quiet" onClick={() => switchTo('account')}>J’ai déjà un compte</button>
        </form>
      )}

      {mode === 'code' && invitation && (
        <form className="card" onSubmit={submit(accept)}>
          <h2>Bienvenue {invitation.display_name}</h2>
          {invitation.role === 'kiosk' ? (
            <p>Cet appareil affichera les listes du foyer. On pourra y cocher et ajouter, sans modifier ni supprimer.</p>
          ) : (
            <>
              <label>Adresse e-mail<input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
              <label>Choisis un mot de passe<input type="password" autoComplete="new-password" minLength={10} required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
              <p className="hint">10 caractères au moins. Ton téléphone peut en proposer un et le retenir.</p>
            </>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary big" disabled={busy}>{invitation.role === 'kiosk' ? 'Connecter cet appareil' : 'Créer mon compte'}</button>
          <button type="button" className="quiet" onClick={() => switchTo('account')}>Annuler</button>
        </form>
      )}
    </main>
  )
}
