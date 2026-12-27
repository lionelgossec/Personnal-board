import { useState } from 'react'
import { listAsText, sortItems, toBuy } from '../lib/shopping'
import { useHome } from '../lib/store'
import type { ShoppingItem } from '../lib/types'
import { AddForm } from './AddForm'
import { Icon } from './Icon'
import { Sheet } from './Sheet'

export function ShoppingList({ limit }: { limit?: number }) {
  const { items, me, online, addItems, patchItems, say } = useHome()
  const [editing, setEditing] = useState<ShoppingItem | null>(null)
  const canEdit = me.role !== 'kiosk'
  const sorted = sortItems(items)
  const done = items.filter((i) => i.done_at)

  async function copy() {
    try {
      await navigator.clipboard.writeText(listAsText(items))
      say('Liste copiée')
    } catch {
      say('La copie est bloquée par le navigateur')
    }
  }

  async function clearDone() {
    const ids = done.map((i) => i.id)
    if (await patchItems(ids, { deleted_at: new Date().toISOString() })) {
      say(`${ids.length} ${ids.length > 1 ? 'articles retirés' : 'article retiré'}, à retrouver dans la corbeille`)
    }
  }

  return (
    <>
      <AddForm label="Ajouter un article" onAdd={(label) => addItems([{ label, quantity: '' }])} disabled={!online} />
      <button className="soft" onClick={copy} disabled={!toBuy(items).length}>Copier la liste</button>
      {sorted.length > 0 ? (
        <ul className="card rows">
          {sorted.slice(0, limit).map((item) => (
            <li key={item.id}>
              <button className="row" aria-pressed={!!item.done_at} disabled={!online}
                onClick={() => patchItems([item.id], { done_at: item.done_at ? null : new Date().toISOString() })}>
                <span className="box round">{item.done_at && <Icon name="check" size={16} />}</span>
                <span className="label">{item.label}</span>
                <span className="meta">{item.quantity}</span>
              </button>
              {canEdit && online && (
                <button className="icon" aria-label={`Modifier ${item.label}`} onClick={() => setEditing(item)}>
                  <Icon name="edit" size={18} />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">La liste est vide. Ajoute le premier article.</p>
      )}
      {canEdit && online && done.length > 0 && (
        <button className="quiet" onClick={clearDone}>Retirer les articles cochés</button>
      )}
      {editing && <ItemSheet item={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function ItemSheet({ item, onClose }: { item: ShoppingItem; onClose: () => void }) {
  const { patchItems, say } = useHome()
  const [label, setLabel] = useState(item.label)
  const [quantity, setQuantity] = useState(item.quantity)
  return (
    <Sheet title="Modifier l’article" onClose={onClose}>
      <form onSubmit={(e) => {
        e.preventDefault()
        void patchItems([item.id], { label: label.trim(), quantity: quantity.trim() })
        onClose()
      }}>
        <label>Article<input value={label} maxLength={120} required pattern=".*\S.*" onChange={(e) => setLabel(e.target.value)} /></label>
        <label>Quantité<input value={quantity} maxLength={40} placeholder="Par exemple 250 g" onChange={(e) => setQuantity(e.target.value)} /></label>
        <button className="primary big">Enregistrer</button>
        <button type="button" className="danger" onClick={async () => {
          onClose()
          if (await patchItems([item.id], { deleted_at: new Date().toISOString() })) say('Article mis à la corbeille')
        }}>Supprimer</button>
        <button type="button" className="quiet" onClick={onClose}>Annuler</button>
      </form>
    </Sheet>
  )
}
