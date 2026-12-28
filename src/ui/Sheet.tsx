import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../lib/store'
import { openLayer, ToastArea } from './Toast'

/** L'élément à retrouver quand le dernier panneau d'une suite se ferme. */
let origin: HTMLElement | null = null

/**
 * Panneau qui monte du bas sur téléphone, centré sur grand écran. Échap, le retour d'Android et l'appui
 * à côté ferment, sauf s'il y a quelque chose à perdre : il faut alors confirmer.
 * `guard` : true, toujours confirmer ; false, jamais ; sinon, dès qu'un champ a été touché.
 * `typing` : le premier champ est prêt à écrire, clavier ouvert.
 */
export function Sheet({ title, onClose, guard, typing, children }: {
  title: string; onClose: () => void; guard?: boolean; typing?: boolean; children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const touched = useRef(false)
  const [layer] = useState(() => Symbol())
  const [asking, setAsking] = useState(false)
  const { say } = useStore()

  useEffect(() => {
    const dialog = ref.current!
    const active = document.activeElement
    const opener = active instanceof HTMLElement && active !== document.body ? active : origin
    origin = null
    dialog.showModal()
    // Un message d'avant l'ouverture cacherait le titre.
    say(null)
    const first = typing && dialog.querySelector<HTMLElement>('input, textarea')
    ;(first || heading.current)?.focus()
    const closeLayer = openLayer(layer)
    return () => {
      closeLayer()
      dialog.close()
      origin = opener
      // Un autre panneau peut prendre la suite : lui seul rendra la place.
      setTimeout(() => {
        if (!opener || origin !== opener) return
        origin = null
        const target = opener.isConnected ? opener : document.querySelector('h1')
        target?.focus({ preventScroll: true })
      })
    }
    // `typing` ne compte qu'à l'ouverture, `say` ne change pas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer])

  function leave() {
    if (guard ?? touched.current) setAsking(true)
    else onClose()
  }

  return createPortal(
    <dialog ref={ref} className="sheet" aria-label={title}
      onCancel={(e) => { e.preventDefault(); e.stopPropagation(); leave() }}
      // Android peut fermer sans demander, au second retour de suite.
      onClose={(e) => { e.stopPropagation(); if (ref.current && !ref.current.open) onClose() }}
      onInput={(e) => { e.stopPropagation(); touched.current = true }}
      onClick={(e) => {
        e.stopPropagation()
        if (e.target === ref.current) leave()
        else if ((e.target as Element).closest('form button[aria-pressed]')) touched.current = true
      }}>
      <ToastArea sheet={layer} />
      <div className="sheet-body">
        <h2 ref={heading} tabIndex={-1} aria-live="polite">{title}</h2>
        {children}
      </div>
      {asking && (
        <div className="leaving" role="alert">
          <b>Rien n’est encore enregistré.</b>
          <div>
            <button type="button" className="danger" onClick={onClose}>Abandonner</button>
            <button type="button" className="primary" onClick={() => setAsking(false)}>Continuer</button>
          </div>
        </div>
      )}
    </dialog>,
    document.body,
  )
}
