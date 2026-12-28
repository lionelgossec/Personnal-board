/** Les valeurs d'avant, pour les seuls champs modifiés : de quoi annuler. */
export const previous = <T extends object, P extends Partial<T>>(item: T, patch: P) =>
  Object.fromEntries(Object.keys(patch).map((key) => [key, item[key as keyof T]])) as P
