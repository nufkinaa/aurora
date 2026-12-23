/** The first letters of a name, for a picture that is not there. */
export const initials = (name: string) =>
  String(name || '')
    .split(/\s+/)
    .map(w => [...w][0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();
