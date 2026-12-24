// How the phone is held while something plays. The next episode opens the way this one was watched: on
// its side or upright, its picture filled or whole, locked or not, as bright as it was made.
export type Held = {wide: boolean; fit: 'fit' | 'fill'; locked: boolean; light: number};
const FRESH: Held = {wide: true, fit: 'fit', locked: false, light: -1};

let now: {of: object; held: Held} | null = null;
export const heldNow = (): Held => ({...(now?.held || FRESH)});
export const hold = (of: object, held: Held) => {
  now = {of, held};
};
export const letGo = (of: object) => {
  if (now?.of === of) now = null;
};
/** Something plays, or the next one has already come in its place. */
export const anyHeld = () => !!now;
