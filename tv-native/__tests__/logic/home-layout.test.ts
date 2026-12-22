// Where Home's column rests for each shelf, and what is on screen there.
import {columnTargets, layoutOf, NO_TARGET, restOffset, visibleBetween} from '../../src/homeLayout';

// The 960×540 canvas: hero 66% of the height, the focused shelf rests at 27, a safe inset below.
const HERO = 356;
const VIEW = 540;
const PAGE_Y = 27;
const POSTER = 247;
const heights = Array.from({length: 11}, () => POSTER);
const L = layoutOf(HERO, heights, VIEW);
const COL_H = HERO + 11 * POSTER + 27;
const rest = (f: number) => restOffset(f < 0 ? undefined : L.tops[f], COL_H, VIEW, PAGE_Y);

test('the focused shelf rests at the top inset, clamped to the end of the column', () => {
  expect(rest(-1)).toBe(0);
  expect(rest(0)).toBe(HERO - PAGE_Y);
  expect(rest(3)).toBe(HERO + 3 * POSTER - PAGE_Y);
  expect(rest(9)).toBe(L.tops[9] - PAGE_Y);
  expect(rest(10)).toBe(COL_H - VIEW);
  expect(rest(10)).toBeLessThan(L.tops[10] - PAGE_Y);
});

test("what shows at rest: the shelf above (its cards' feet), the focused one, the next, the heading after", () => {
  expect(visibleBetween(rest(5), rest(5), L)).toEqual({from: 4, to: 7});
  expect(visibleBetween(0, 0, L)).toEqual({from: 0, to: 0});
  // travelling: everything the slide passes
  expect(visibleBetween(rest(5), rest(2), L)).toEqual({from: 1, to: 7});
});

test('an empty shelf draws nothing', () => {
  expect(visibleBetween(0, 0, layoutOf(HERO, [0, POSTER], VIEW))).toEqual({from: 1, to: 1});
  expect(visibleBetween(0, 0, layoutOf(HERO, [0], VIEW))).toBeNull();
});

test("the native column's targets: the same resting places as offsets, a hole for a shelf not measured", () => {
  const holed: number[] = [400];
  holed[2] = 900;
  expect(columnTargets(holed, 3000, 540, 27)).toEqual([-373, NO_TARGET, -873]);
  // the hero band's own zero is not a "not measured"
  expect(columnTargets([10], 3000, 540, 27)).toEqual([0]);
});
