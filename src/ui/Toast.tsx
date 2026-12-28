import { useSyncExternalStore } from 'react'
import { useStore } from '../lib/store'

// Un panneau ouvert cache tout ce qui est derrière lui : le message s'affiche dans celui du dessus.
let sheets: symbol[] = []
const listeners = new Set<() => void>()
const update = (next: symbol[]) => {
  sheets = next
  listeners.forEach((l) => l())
}
export function openLayer(sheet: symbol) {
  update([...sheets, sheet])
  return () => update(sheets.filter((s) => s !== sheet))
}

export function ToastArea({ sheet }: { sheet?: symbol }) {
  const { toast, say } = useStore()
  const top = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => sheets.at(-1))
  return (
    <div className={sheet ? 'sheet-toast' : 'toast-area'} role="status">
      {toast && top === sheet && (
        <div className="toast">
          {toast.text}
          {toast.action && <button type="button" onClick={() => { toast.action!.run(); say(null) }}>{toast.action.label}</button>}
        </div>
      )}
    </div>
  )
}
