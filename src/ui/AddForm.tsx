import { useState, type ReactNode } from 'react'

/** Sur téléphone, `docked` le garde au-dessus du menu, à portée de pouce. `children` : la suite de l'ajout. */
export function AddForm({ label, onAdd, disabled, docked, children }: {
  label: string
  onAdd: (text: string) => Promise<unknown>
  disabled?: boolean
  docked?: boolean
  children?: ReactNode
}) {
  const [text, setText] = useState('')
  return (
    <div className={docked ? 'adding dock' : 'adding'}>
      {children}
      <form className="add" onSubmit={async (e) => {
        e.preventDefault()
        const value = text.trim()
        if (!value) return
        setText('')
        // Échec : on rend le texte plutôt que de le faire retaper.
        if (!(await onAdd(value))) setText((typed) => typed || value)
      }}>
        <input aria-label={label} placeholder={label} value={text} maxLength={120} autoComplete="off"
          enterKeyHint="done" disabled={disabled} onChange={(e) => setText(e.target.value)} />
        <button className="primary" disabled={disabled}>Ajouter</button>
      </form>
    </div>
  )
}
