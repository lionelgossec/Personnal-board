const same = (a: unknown, b: unknown) => a === b || (Array.isArray(a) && String(a) === String(b ?? []))

/** Seulement ce qui a changé, pour ne pas écraser une modification faite ailleurs. */
export const changes = <T extends object>(next: T, before: Partial<T>) =>
  Object.fromEntries(Object.entries(next).filter(([key, value]) => !same(value, before[key as keyof T]))) as Partial<T>

/** Les valeurs d'avant, pour les seuls champs modifiés : de quoi annuler. */
export const previous = <T extends object, P extends Partial<T>>(item: T, patch: P) =>
  Object.fromEntries(Object.keys(patch).map((key) => [key, item[key as keyof T]])) as P
