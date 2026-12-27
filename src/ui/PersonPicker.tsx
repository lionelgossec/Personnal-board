import { useHome } from '../lib/store'

/** null = « Nous deux ». */
export function PersonPicker({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const { members } = useHome()
  const people = [...members.filter((m) => m.role !== 'kiosk').map((m) => [m.id, m.display_name] as const), [null, 'Nous deux'] as const]
  return (
    <fieldset>
      <legend>Pour qui ?</legend>
      <div className="chips">
        {people.map(([id, name]) => (
          <button type="button" key={name + id} aria-pressed={value === id} onClick={() => onChange(id)}>{name}</button>
        ))}
      </div>
    </fieldset>
  )
}
