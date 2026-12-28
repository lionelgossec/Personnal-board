import { useLayoutEffect, useRef, type ReactNode } from 'react'

/**
 * Ce qui sert à ajouter ou à parler : sur téléphone, fixé juste au-dessus des onglets, un seul par page.
 * Sa hauteur réelle est donnée à la page (`--dock-height`) pour que rien ne reste caché dessous.
 */
export function Dock({ className = '', children }: { className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const measure = () => document.documentElement.style.setProperty('--dock-height', `${box.current!.offsetHeight}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box.current!, { box: 'border-box' })
    return () => observer.disconnect()
  }, [])
  return <div ref={box} className={`dock ${className}`.trim()}>{children}</div>
}
