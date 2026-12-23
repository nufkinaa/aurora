// How an icon is written for the native view that draws it (ui/view/AuroraGlyphView.kt): its parts, each a
// letter and what follows it, with | between them, on a square of 24 by 24. An icon drawn by
// react-native-svg was four or five views and a quarter of what a page costs to make.
//
//   l<path>  a line, 1.9 wide with round ends
//   f<path>  a filled shape (e<path>: where it lies on itself, a hole)
//   t<x> <y> <size> <weight> <words>  words, their middle at x
//   m<a> <b> <c> <d> <e> <f>  moves every part after it (an SVG matrix)
export const line = (...paths: string[]) => paths.map(d => `l${d}`).join('|');
export const fill = (...paths: string[]) => paths.map(d => `f${d}`).join('|');

const n = (v: number) => String(Math.round(v * 1000) / 1000);
/** A box with round corners, as a path. */
export const box = (x: number, y: number, w: number, h: number, r: number) =>
  `M${n(x + r)} ${n(y)}h${n(w - 2 * r)}a${n(r)} ${n(r)} 0 0 1 ${n(r)} ${n(r)}v${n(h - 2 * r)}a${n(r)} ${n(r)} 0 0 1 ${n(-r)} ${n(r)}h${n(2 * r - w)}a${n(r)} ${n(r)} 0 0 1 ${n(-r)} ${n(-r)}v${n(2 * r - h)}a${n(r)} ${n(r)} 0 0 1 ${n(r)} ${n(-r)}z`;
export const circle = (x: number, y: number, r: number) => `M${n(x + r)} ${n(y)}a${n(r)} ${n(r)} 0 1 1 ${n(-2 * r)} 0a${n(r)} ${n(r)} 0 1 1 ${n(2 * r)} 0z`;

// (one object per size: the same style again is no work for React)
const sizes = new Map<number, {width: number; height: number}>();
export const square = (size: number) => {
  let s = sizes.get(size);
  if (!s) sizes.set(size, (s = {width: size, height: size}));
  return s;
};
