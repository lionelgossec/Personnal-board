import { useEffect, useRef, type ComponentProps } from 'react'

type Props = Omit<ComponentProps<'textarea'>, 'value' | 'onChange' | 'ref'> & { value: string; onValue: (value: string) => void }

/** Champ de plusieurs lignes, jamais plus petit que ce qui y est écrit (voir `.grow` dans les styles). */
export function Lines({ value, onValue, ...rest }: Props) {
  return (
    <span className="grow" data-text={value || rest.placeholder}>
      <textarea {...rest} value={value} onChange={(e) => onValue(e.target.value)} />
    </span>
  )
}

/**
 * Un nom ou une phrase : tout reste visible, car le champ passe à la ligne et grandit au lieu de défiler
 * sur le côté. Il se comporte comme un champ d'une ligne : « Entrée » valide, aucun retour n'est gardé.
 */
export function Line({ required, ...props }: Props) {
  const box = useRef<HTMLSpanElement>(null)
  const blank = required && !!props.value && !props.value.trim()
  useEffect(() => {
    box.current!.querySelector('textarea')!.setCustomValidity(blank ? 'Écris au moins un mot.' : '')
  }, [blank])
  return (
    <span ref={box} className="line">
      <Lines rows={1} enterKeyHint="done" {...props} required={required}
        onValue={(text) => props.onValue(text.replace(/\s*[\r\n]+\s*/g, ' '))}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
          e.preventDefault()
          // Comme le navigateur le fait pour un champ d'une ligne : le bouton d'envoi, s'il est actif.
          e.currentTarget.form?.querySelector<HTMLButtonElement>('button:not([type=button])')?.click()
        }} />
    </span>
  )
}
