import type { Alert } from './types'

export const chosen = (value: string) => value.split('+')

/** Un appui ajoute ou retire un rappel. « none » remplace tout, et revient quand il n'en reste pas. L'ordre est celui de `options`. */
export function toggleReminder<T extends string>(value: T, choice: string, options: string[]) {
  const on = chosen(value)
  const next = choice === 'none' ? []
    : options.filter((o) => o !== 'none' && (o === choice ? !on.includes(o) : on.includes(o)))
  return (next.join('+') || 'none') as T
}

/** Quand les rappels d'un rendez-vous arriveront, dans l'ordre où ils arrivent. */
export function reminderText(value: Alert, timed: boolean) {
  const on = chosen(value)
  const parts = [
    on.includes('eve') && 'la veille à 18 h',
    !timed && on.some((o) => o === 'hour' || o === 'quarter') && 'à 8 h ce jour-là',
    timed && on.includes('hour') && 'une heure avant',
    timed && on.includes('quarter') && '15 minutes avant',
  ].filter(Boolean)
  if (!parts.length) return ''
  return `${parts.length > 1 ? 'Rappels' : 'Rappel'} ${parts.join(', ').replace(/, (?=[^,]*$)/, ' et ')}.`
}
