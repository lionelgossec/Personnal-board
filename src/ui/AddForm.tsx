import { useState } from 'react'

export function AddForm({ label, onAdd, disabled }: {
  label: string
  onAdd: (text: string) => Promise<unknown>
  disabled?: boolean
}) {
  const [text, setText] = useState('')
  return (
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
  )
}
