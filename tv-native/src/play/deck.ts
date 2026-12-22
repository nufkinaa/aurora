// The card deck of the phone's games (Taste, Pick together). Pure.
// How many cards the deck still shows: the one on top, the next, two plates.
export const depthOf = (left: number) => Math.max(0, Math.min(4, Math.floor(Number(left) || 0)));

// How many plates lie under the two real cards: fewer than 4 cards left = one
// plate, fewer than 3 = none. The deck visibly runs out.
export const platesOf = (left: number) => Math.max(0, depthOf(left) - 2);

// Where the cards under the top one lie: the next card, then the two plates.
// On the website a card is scaled about its bottom edge, so `peek` is simply
// how far it shows under the one above. A View here is scaled about its
// centre, so the same resting place is a shift of peek + the half it lost.
const LAYERS = [
  {peek: 8, scale: 0.95}, // the next card
  {peek: 15, scale: 0.9}, // a plate
  {peek: 22, scale: 0.85}, // the last plate
] as const;
export const layerAt = (k: number, height: number) => {
  const l = LAYERS[Math.max(0, Math.min(LAYERS.length - 1, k))];
  return {translateY: +(l.peek + ((1 - l.scale) * height) / 2).toFixed(1), scale: l.scale};
};
