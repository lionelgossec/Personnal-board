import { useEffect, useRef, type ReactNode } from 'react'

/** Panneau qui monte du bas sur téléphone, centré sur grand écran. Échap et l'appui à côté ferment. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} className="sheet" aria-label={title}
      onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onClose() }}
      onClick={(e) => { e.stopPropagation(); if (e.target === ref.current) onClose() }}>
      <div className="sheet-body">
        <h2>{title}</h2>
        {children}
      </div>
    </dialog>
  )
}
