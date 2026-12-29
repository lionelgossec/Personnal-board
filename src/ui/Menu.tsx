import { useLayoutEffect, useRef, useState } from 'react'
import { Icon, type IconName } from './Icon'

export type Tab = { path: string; name: string; icon: IconName }

/** Au téléphone, cinq onglets se voient et les autres viennent en faisant glisser ; une flèche dit qu'il y a une suite. */
export function Menu({ tabs, current }: { tabs: Tab[]; current: string }) {
  const bar = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState({ before: false, after: false })
  const look = useRef(() => {
    const { scrollLeft, scrollWidth, clientWidth } = bar.current!
    const next = { before: scrollLeft > 8, after: scrollWidth - clientWidth - scrollLeft > 8 }
    setMore((old) => (old.before === next.before && old.after === next.after ? old : next))
  }).current
  useLayoutEffect(() => {
    const observer = new ResizeObserver(look)
    observer.observe(bar.current!)
    return () => observer.disconnect()
  }, [look])
  // L'onglet ouvert reste visible, même quand on y arrive par l'accueil.
  useLayoutEffect(() => {
    const tab = bar.current!.querySelector('[aria-current]')
    if (!tab) return
    const seen = bar.current!.getBoundingClientRect()
    const { left, right, width } = tab.getBoundingClientRect()
    // Au bord, la flèche le couvrirait : il passe au milieu.
    if (left < seen.left + width / 2 || right > seen.right - width / 2) bar.current!.scrollLeft += (left + right - seen.left - seen.right) / 2
  }, [current])
  return (
    <nav aria-label="Menu principal">
      <div className="menu-tabs" ref={bar} onScroll={look}>
        {tabs.map((t) => (
          <a key={t.path} href={`#/${t.path}`} aria-current={t.path === current ? 'page' : undefined}>
            <Icon name={t.icon} /><span>{t.name}</span>
          </a>
        ))}
      </div>
      {more.before && <span className="menu-more before"><Icon name="back" size={16} /></span>}
      {more.after && <span className="menu-more after"><Icon name="forward" size={16} /></span>}
    </nav>
  )
}
