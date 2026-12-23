// Where Home's column rests for each shelf, and what is on screen there.
import {columnTargets, homeHeroH, layoutOf, NO_TARGET, restOffset, visibleBetween} from '../../src/homeLayout';

// The 960×540 canvas: the first screen's 350, Continue Watching under it, then poster shelves.
const HERO = 350;
const VIEW = 540;
const PAGE_Y = 27;
const WIDE = 190;
const POSTER = 257;
const heights = [WIDE, ...Array.from({length: 10}, () => POSTER)];
const L = layoutOf(HERO, heights, VIEW);
const COL_H = HERO + WIDE + 10 * POSTER + 27;
const rest = (f: number) => (f < 0 ? 0 : restOffset(f, L, COL_H, PAGE_Y)!);

test('the first shelf stays under the title it drives; a taller one goes up just enough to show whole', () => {
  expect(rest(0)).toBe(0);
  expect(restOffset(0, layoutOf(HERO, [POSTER], VIEW), 2000, PAGE_Y)).toBe(HERO + POSTER - 21 + 19 - VIEW);
});

test("Home's large picture leaves Continue Watching whole, on a screen of any shape: the focus on it slides nothing", () => {
  for (const view of [607.5, 675, 540]) {
    const top = homeHeroH(view, 4) + 4;
    expect(restOffset(0, layoutOf(top, [WIDE, POSTER], view), 3000, PAGE_Y)).toBe(0);
    expect(top + WIDE).toBeGreaterThan(view); // (and the next heading is not on the screen)
  }
});

test('the others rest at the top inset; the last two share one screen, with the heading in its place', () => {
  expect(rest(1)).toBe(HERO + WIDE - PAGE_Y);
  expect(rest(9)).toBe(L.tops[9] - PAGE_Y);
  expect(rest(10)).toBe(rest(9));
});

test('the last shelf far from any other start: the end of the column', () => {
  const tall = layoutOf(HERO, [WIDE, 400, 200], VIEW);
  const colH = HERO + WIDE + 600 + 27;
  expect(restOffset(2, tall, colH, PAGE_Y)).toBe(colH - VIEW);
});

test('a short page (faces, one shelf) keeps no strip of what is above it at the top', () => {
  const short = layoutOf(HERO, [180, POSTER], VIEW);
  const colH = HERO + 180 + POSTER + 27;
  expect(colH - VIEW).toBeLessThan(HERO - PAGE_Y); // (the end of the column)
  expect(restOffset(1, short, colH, PAGE_Y)).toBe(HERO - PAGE_Y);
});

test("what shows at rest: the shelf above (its cards' feet), the focused one and the next, no cut heading", () => {
  expect(visibleBetween(rest(5), rest(5), L)).toEqual({from: 4, to: 6});
  expect(visibleBetween(0, 0, L)).toEqual({from: 0, to: 0});
  // travelling: everything the slide passes
  expect(visibleBetween(rest(5), rest(2), L)).toEqual({from: 1, to: 6});
});

test('an empty shelf draws nothing', () => {
  expect(visibleBetween(0, 0, layoutOf(HERO, [0, POSTER], VIEW))).toEqual({from: 1, to: 1});
  expect(visibleBetween(0, 0, layoutOf(HERO, [0], VIEW))).toBeNull();
});

test("the native column's targets: the same resting places as offsets, a hole for a shelf not measured", () => {
  const tops: number[] = [350];
  tops[2] = 900;
  expect(columnTargets({tops, h: [WIDE, POSTER, POSTER], viewportH: VIEW}, 3000, PAGE_Y)).toEqual([0, NO_TARGET, -873]);
  // the first shelf's height is not known yet
  expect(columnTargets({tops: [350], h: [], viewportH: VIEW}, 3000, PAGE_Y)).toEqual([NO_TARGET]);
});
