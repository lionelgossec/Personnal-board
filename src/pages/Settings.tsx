import { useCallback, useEffect, useState } from 'react'
import { callFunction, run, supabase } from '../lib/api'
import type { Backup } from '../lib/backup'
import { disablePush, enablePush, pushState, type PushState } from '../lib/push'
import { useHome } from '../lib/store'
import type { Role, ShoppingItem, Task } from '../lib/types'

const longDate = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
const roleName: Record<Role, string> = { owner: 'Responsable', adult: 'Adulte', kiosk: 'Appareil partagé' }

export function Settings() {
  const { me, online, signOut, attempt } = useHome()
  const [leaving, setLeaving] = useState(false)
  if (!online) return <p className="empty">Les réglages reviendront avec le réseau.</p>
  return (
    <>
      {me.role !== 'kiosk' && <Notifications />}
      {me.role !== 'kiosk' && <Members />}
      {me.role !== 'kiosk' && <Trash />}
      {me.role === 'owner' && <BackupSection />}
      <section className="card">
        <h2>Cet appareil</h2>
        <p>{me.role === 'kiosk' ? 'Accès Foyer : cocher et ajouter.' : `Connecté en tant que ${me.display_name}.`}</p>
        {leaving ? (
          <>
            <p className="notice">{me.role === 'kiosk'
              ? 'Il faudra un nouveau code d’invitation pour reconnecter cet appareil.'
              : 'La liste enregistrée sur cet appareil sera effacée.'}</p>
            <button className="danger" onClick={() => attempt(async () => {
              if (me.role !== 'kiosk') await disablePush()
              await signOut()
            })}>Confirmer la déconnexion</button>
            <button className="quiet" onClick={() => setLeaving(false)}>Annuler</button>
          </>
        ) : (
          <button className="soft" onClick={() => setLeaving(true)}>Se déconnecter</button>
        )}
      </section>
    </>
  )
}

function Notifications() {
  const { attempt, say } = useHome()
  const [state, setState] = useState<PushState>()
  const [busy, setBusy] = useState(false)
  const check = useCallback(() => void pushState().then(setState), [])
  useEffect(check, [check])

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true)
    await attempt(action)
    setBusy(false)
    check()
  }

  return (
    <section className="card">
      <h2>Notifications</h2>
      {state === 'install-first' && <p>Sur iPhone et iPad, installe d’abord l’application : bouton Partager, puis « Sur l’écran d’accueil ». Ouvre-la ensuite depuis sa nouvelle icône.</p>}
      {state === 'unsupported' && <p>Ce navigateur ne gère pas les notifications. Les échéances restent visibles sur l’accueil.</p>}
      {state === 'blocked' && <p>Les notifications sont bloquées. Autorise « Mon Assistant » dans les réglages de l’appareil, puis reviens ici.</p>}
      {state === 'off' && (
        <>
          <p>Reçois un rappel sur cet appareil quand une de tes tâches arrive à échéance.</p>
          <button className="primary big" disabled={busy} onClick={() => act(enablePush)}>Activer les notifications</button>
        </>
      )}
      {state === 'on' && (
        <>
          <p>Activées sur cet appareil.</p>
          <button className="soft" disabled={busy} onClick={() => act(async () => {
            const { sent } = await callFunction<{ sent: number }>('push', { action: 'test' })
            say(sent ? 'Notification d’essai envoyée' : 'Aucun appareil n’a pu être joint. Désactive puis réactive.')
          })}>Envoyer un essai</button>
          <button className="quiet" disabled={busy} onClick={() => act(disablePush)}>Désactiver sur cet appareil</button>
        </>
      )}
    </section>
  )
}

function Members() {
  const { me, members, attempt } = useHome()
  const [invites, setInvites] = useState<{ id: string; display_name: string; expires_at: string }[]>([])
  const [name, setName] = useState('')
  const [role, setRole] = useState<Role>('adult')
  const [code, setCode] = useState<{ name: string; code: string } | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const owner = me.role === 'owner'

  const load = useCallback(() => {
    if (!owner) return
    void attempt(async () => {
      setInvites(await run(
        supabase.from('invitations').select('id, display_name, expires_at')
          .is('used_at', null).gt('expires_at', new Date().toISOString()).order('created_at'),
      ) ?? [])
    })
  }, [attempt, owner])
  useEffect(load, [load, members.length])

  return (
    <section className="card">
      <h2>Le foyer</h2>
      <ul className="plain">
        {members.map((m) => (
          <li key={m.id}>
            <span className="label">{m.display_name}<span className="due">{roleName[m.role]}</span></span>
            {owner && m.role !== 'owner' && (removing === m.id ? (
              <button className="danger small" onClick={() => attempt(() => run(supabase.rpc('remove_member', { member: m.id })))}>Confirmer le retrait</button>
            ) : (
              <button className="quiet small" onClick={() => setRemoving(m.id)}>Retirer</button>
            ))}
          </li>
        ))}
        {invites.map((i) => (
          <li key={i.id}>
            <span className="label">{i.display_name}<span className="due">Invitation valable jusqu’au {longDate(i.expires_at)}</span></span>
            <button className="quiet small" onClick={async () => {
              await attempt(() => run(supabase.from('invitations').delete().eq('id', i.id)))
              setCode(null)
              load()
            }}>Annuler</button>
          </li>
        ))}
      </ul>
      {code && (
        <div className="notice" role="status">
          <p>Code pour {code.name}, à saisir dans l’application sur son appareil :</p>
          <p className="code">{code.code}</p>
          <p>Il sert une seule fois, pendant 48 heures. Il ne sera plus affiché.</p>
        </div>
      )}
      {owner && (
        <form onSubmit={(e) => {
          e.preventDefault()
          void attempt(async () => {
            const created = await run(supabase.rpc('create_invitation', { name: name.trim(), invited_role: role }))
            setCode({ name: name.trim(), code: created })
            setName('')
          }).then(load)
        }}>
          <label>Inviter<input value={name} maxLength={30} required pattern=".*\S.*" placeholder="Prénom, ou « iPad »" onChange={(e) => setName(e.target.value)} /></label>
          <div className="chips" role="group" aria-label="Type d’accès">
            <button type="button" aria-pressed={role === 'adult'} onClick={() => setRole('adult')}>Adulte</button>
            <button type="button" aria-pressed={role === 'kiosk'} onClick={() => setRole('kiosk')}>iPad partagé</button>
          </div>
          <button className="primary big">Créer un code</button>
        </form>
      )}
    </section>
  )
}

function Trash() {
  const { attempt } = useHome()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<ShoppingItem[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const load = useCallback(() => attempt(async () => {
    const [deletedItems, deletedTasks] = await Promise.all([
      run(supabase.from('shopping_items').select('*').not('deleted_at', 'is', null).order('deleted_at', { ascending: false })),
      run(supabase.from('tasks').select('*').not('deleted_at', 'is', null).order('deleted_at', { ascending: false })),
    ])
    setItems(deletedItems ?? [])
    setTasks(deletedTasks ?? [])
  }), [attempt])
  useEffect(() => { if (open) void load() }, [open, load])

  const rows = [
    ...tasks.map((t) => ({ table: 'tasks', kind: 'Tâche', id: t.id, name: t.title, at: t.deleted_at! })),
    ...items.map((i) => ({ table: 'shopping_items', kind: 'Course', id: i.id, name: i.label, at: i.deleted_at! })),
  ].sort((a, b) => (a.at > b.at ? -1 : 1))

  return (
    <section className="card">
      <h2>Corbeille</h2>
      <p>Ce qui est supprimé reste ici 30 jours.</p>
      {!open ? <button className="soft" onClick={() => setOpen(true)}>Ouvrir la corbeille</button> : rows.length ? (
        <ul className="plain">
          {rows.map((r) => (
            <li key={r.id}>
              <span className="label">{r.name}<span className="due">{r.kind}, supprimée le {longDate(r.at)}</span></span>
              <button className="quiet small" onClick={async () => {
                await attempt(() => run(supabase.from(r.table).update({ deleted_at: null }).eq('id', r.id)))
                void load()
              }}>Restaurer</button>
            </li>
          ))}
        </ul>
      ) : <p className="empty">La corbeille est vide.</p>}
    </section>
  )
}

function BackupSection() {
  const { household, attempt, say } = useHome()
  const [secret, setSecret] = useState<{ secret: string; publicKey: string } | null>(null)
  const [proof, setProof] = useState('')
  const [restoring, setRestoring] = useState(false)
  const last = household.last_backup_at
  const stale = household.backup_public_key && (!last || Date.now() - Date.parse(last) > 2 * 86_400_000)

  return (
    <section className="card">
      <h2>Sauvegarde</h2>
      {household.backup_public_key
        ? <p>{last ? `Dernière sauvegarde : ${longDate(last)}.` : 'Clé enregistrée. La première sauvegarde aura lieu cette nuit.'}</p>
        : <p>Chaque nuit, une copie chiffrée de vos listes. Il faut d’abord créer la clé qui permet de la relire.</p>}
      {last && stale && <p className="error" role="alert">Aucune sauvegarde depuis plus de deux jours.</p>}

      {!secret && !household.backup_public_key && (
        <button className="primary big" onClick={() => attempt(async () => {
          const { createBackupKey } = await import('../lib/backup')
          setSecret(await createBackupKey())
        })}>Créer la clé</button>
      )}
      {secret && (
        <form onSubmit={(e) => {
          e.preventDefault()
          if (proof.trim().toUpperCase() !== secret.secret.slice(-6)) return say('Ce ne sont pas les 6 derniers signes de la clé')
          void attempt(() => run(supabase.rpc('set_backup_key', { public_key: secret.publicKey }))).then((saved) => {
            if (saved) setSecret(null)
          })
        }}>
          <div className="notice">
            <p><b>Garde cette clé dans ton gestionnaire de mots de passe.</b> Sans elle, les sauvegardes sont illisibles. Elle ne sera plus jamais affichée.</p>
            <p className="code key">{secret.secret}</p>
            <button type="button" className="soft" onClick={() => navigator.clipboard.writeText(secret.secret).then(() => say('Clé copiée'), () => say('La copie est bloquée par le navigateur'))}>Copier la clé</button>
          </div>
          <label>Une fois rangée, tape ses 6 derniers signes<input value={proof} required autoComplete="off" autoCapitalize="characters" onChange={(e) => setProof(e.target.value)} /></label>
          <button className="primary big">C’est rangé</button>
        </form>
      )}
      {household.backup_public_key && (restoring
        ? <Restore onClose={() => setRestoring(false)} />
        : <button className="soft" onClick={() => setRestoring(true)}>Restaurer une sauvegarde</button>)}
    </section>
  )
}

function Restore({ onClose }: { onClose: () => void }) {
  const { attempt, say } = useHome()
  const [file, setFile] = useState<File | null>(null)
  const [key, setKey] = useState('')
  const [backup, setBackup] = useState<Backup | null>(null)
  const kept = (rows: { deleted_at: string | null }[]) => rows.filter((r) => !r.deleted_at).length

  if (backup) {
    return (
      <div className="notice">
        <p><b>Sauvegarde du {longDate(backup.exported_at)}</b> : {kept(backup.shopping_items)} courses et {kept(backup.tasks)} tâches.</p>
        <p>Vos listes reviendront à cet état. Ce qui a été ajouté depuis ira dans la corbeille.</p>
        <button className="danger" onClick={() => attempt(() => run(supabase.rpc('restore_backup', { backup }))).then((ok) => {
          if (!ok) return
          say('Sauvegarde restaurée')
          onClose()
        })}>Restaurer cette sauvegarde</button>
        <button className="quiet" onClick={onClose}>Annuler</button>
      </div>
    )
  }
  return (
    <form onSubmit={(e) => {
      e.preventDefault()
      void attempt(async () => {
        const { openBackup } = await import('../lib/backup')
        setBackup(await openBackup(new Uint8Array(await file!.arrayBuffer()), key))
      })
    }}>
      <label>Fichier de sauvegarde<input type="file" required onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
      <label>Clé de sauvegarde<input type="password" autoComplete="off" required placeholder="AGE-SECRET-KEY-1…" value={key} onChange={(e) => setKey(e.target.value)} /></label>
      <p className="hint">Le fichier est ouvert sur cet appareil. La clé n’est envoyée nulle part.</p>
      <button className="primary big">Vérifier le fichier</button>
      <button type="button" className="quiet" onClick={onClose}>Annuler</button>
    </form>
  )
}
