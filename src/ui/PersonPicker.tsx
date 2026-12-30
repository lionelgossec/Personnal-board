import { useHome } from '../lib/store'
import { togglePerson } from '../lib/tasks'

/** Une ou plusieurs personnes ; aucune = « Nous deux ». */
export function PersonPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  return (
    <fieldset>
      <legend>Pour qui ? <span className="meta">Une ou plusieurs personnes</span></legend>
      <div className="chips"><PersonChips value={value} onChange={onChange} /></div>
    </fieldset>
  )
}

export function PersonChips({ value, onChange, disabled }: { value: string[]; onChange: (ids: string[]) => void; disabled?: boolean }) {
  const { members } = useHome()
  const people = [...members.filter((m) => m.role !== 'kiosk').map((m) => [m.id, m.display_name] as const), [null, 'Nous deux'] as const]
  return people.map(([id, name]) => (
    <button type="button" key={name + id} aria-pressed={id ? value.includes(id) : !value.length} disabled={disabled}
      onClick={() => onChange(togglePerson(value, id, members))}>{name}</button>
  ))
}
