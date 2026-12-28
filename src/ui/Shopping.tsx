import { useEffect, useRef, useState } from 'react'
import { itemKey } from '../lib/meals'
import { byAisle, listAsText, sortItems } from '../lib/shopping'
import { useHome } from '../lib/store'
import type { ShoppingItem } from '../lib/types'
import { previous } from '../lib/undo'
import { AddForm } from './AddForm'
import { Icon } from './Icon'
import { Sheet } from './Sheet'

export function ShoppingList() {
  const { items, me, online, addItems, patchItems, say } = useHome()
  const [editing, setEditing] = useState<ShoppingItem | null>(null)
  /** L'article qu'on vient d'ajouter, ou qui y était déjà : montré un instant dans son rayon. */
  const [shown, setShown] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const canEdit = me.role !== 'kiosk'
  const aisles = byAisle(items)
  const left = aisles.reduce((n, [, inside]) => n + inside.length, 0)
  const done = sortItems(items).filter((i) => i.done_at)

  useEffect(() => {
    if (!shown) return
    list.current?.querySelector('.shown')?.scrollIntoView({ block: 'nearest' })
    const timer = setTimeout(() => setShown(null), 2500)
    return () => clearTimeout(timer)
  }, [shown])

  async function add(label: string) {
    const same = items.find((i) => !i.done_at && itemKey(i.label) === itemKey(label))
    if (same) {
      setShown(itemKey(label))
      say(`${same.label} : déjà dans la liste`)
      return true
    }
    const saved = await addItems([{ label, quantity: '' }])
    if (saved) setShown(itemKey(label))
    return saved
  }

  async function toggle(item: ShoppingItem) {
    const done_at = item.done_at ? null : new Date().toISOString()
    if ((await patchItems([item.id], { done_at })) && done_at) {
      say({ text: `${item.label} : coché`, action: { label: 'Annuler', run: () => void patchItems([item.id], { done_at: null }) } })
    }
  }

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

  const row = (item: ShoppingItem) => (
    <li key={item.id} className={!item.done_at && itemKey(item.label) === shown ? 'shown' : undefined}>
      <button className="row" aria-pressed={!!item.done_at} disabled={!online} onClick={() => toggle(item)}>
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
  )

  return (
    <>
      <AddForm docked label="Ajouter un article" onAdd={add} disabled={!online} />
      <div className="tally">
        <h2>{left ? `${left} à acheter` : 'Rien à acheter'}</h2>
        {left > 0 && <button className="quiet" onClick={copy}>Copier la liste</button>}
      </div>
      {items.length > 0 ? (
        <div className="card aisles" ref={list}>
          {aisles.map(([name, inside]) => (
            <section key={name}>
              {(aisles.length > 1 || name !== 'Autres') && <h3>{name}</h3>}
              <ul className="rows">{inside.map(row)}</ul>
            </section>
          ))}
          {done.length > 0 && <section><h3>Cochés</h3><ul className="rows">{done.map(row)}</ul></section>}
        </div>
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
      <form onSubmit={async (e) => {
        e.preventDefault()
        onClose()
        const next = { label: label.trim(), quantity: quantity.trim() }
        if (next.label === item.label && next.quantity === item.quantity) return
        if (await patchItems([item.id], next)) {
          say({ text: 'Article modifié', action: { label: 'Annuler', run: () => void patchItems([item.id], previous(item, next)) } })
        }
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
