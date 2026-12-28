import { useState } from 'react'
import { byDue, categories, dueHouse } from '../lib/house'
import { useHome } from '../lib/store'
import type { HomeCategory } from '../lib/types'
import { HouseForm, HouseRow, HouseSheet } from '../ui/House'

export function houseOver(due: number) {
  return due ? `${due} ${due > 1 ? 'échéances' : 'échéance'} à faire` : 'Rien d’urgent'
}

export function House() {
  const { homeItems, loaded, online } = useHome()
  const [filter, setFilter] = useState<HomeCategory | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const shown = homeItems.filter((i) => !filter || i.category === filter).sort(byDue)
  const open = homeItems.find((i) => i.id === openId)
  if (!loaded) return <p className="empty">{online ? 'Chargement…' : 'La maison reviendra avec le réseau.'}</p>
  return (
    <>
      <div className="chips" role="group" aria-label="Filtrer par rubrique">
        <button aria-pressed={!filter} onClick={() => setFilter(null)}>Tout</button>
        {categories.map(([id, name]) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{name}</button>)}
      </div>
      {shown.length
        ? <ul className="card rows house">{shown.map((i) => <HouseRow key={i.id} item={i} onOpen={() => setOpenId(i.id)} />)}</ul>
        : <p className="empty">{filter ? 'Rien dans cette rubrique pour l’instant.' : 'Commence par ce qui revient souvent : un filtre à nettoyer, une révision, la haie.'}</p>}
      <button className="primary big" disabled={!online} onClick={() => setAdding(true)}>Ajouter</button>
      <p className="hint">Le jour venu, ce qui a une échéance s’affiche aussi dans les tâches.</p>
      {open && <HouseSheet key={open.id} item={open} onClose={() => setOpenId(null)} />}
      {adding && <HouseForm category={filter ?? undefined} onClose={() => setAdding(false)} />}
    </>
  )
}

export function HouseTile() {
  const { homeItems, loaded } = useHome()
  const due = dueHouse(homeItems)
  const next = homeItems.filter((i) => i.due_on).sort(byDue)[0]
  return (
    <a className="tile sage" href="#/maison">
      <span>Maison</span>
      <strong>{!loaded ? '…' : due.length ? `${due.length} à faire` : 'Rien d’urgent'}</strong>
      <span className="clip">{next?.title ?? 'Entretien, jardin…'}</span>
    </a>
  )
}
