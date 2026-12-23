// The recycling shelf's slot rule (src/shelfPool.ts), walked over the real window
// (src/rowWindow.ts) the way a remote walks a shelf: whatever the press pattern, every
// card of the window has exactly one slot, a card keeps its slot while it stays, and the
// focused card never loses its slot.
import {assignSlots, Slots} from '../../src/shelfPool';
import {At, MARGINS, mountedAt, moved, restWindow, RowGeom, Win} from '../../src/rowWindow';

const GEOM: RowGeom = {step: 138, cardW: 124, contentLeft: 84, right: 48, viewportW: 960, lead: 1};
const keys = (w: Win) => Array.from({length: w.to - w.from}, (_, i) => `t${w.from + i}`);

test('a fresh shelf: the cards that show, in slots 0…', () => {
  expect(assignSlots([], keys(restWindow(24, GEOM)))).toEqual(['t0', 't1', 't2', 't3', 't4', 't5', 't6']);
});

test('a held RIGHT to the end and LEFT back: the rules hold at every step, and the cards that pass are handed on', () => {
  const n = 40;
  let at: At = null;
  let slots: Slots = assignSlots([], keys(restWindow(n, GEOM)));
  let made = slots.length;
  let let_go = 0;
  const walk = [...Array.from({length: n}, (_, f) => f), ...Array.from({length: n - 1}, (_, i) => n - 2 - i)];
  let f0 = 0;
  for (const f of walk) {
    at = moved(at, f, f < f0 ? -1 : 1, MARGINS, n, GEOM);
    const want = keys(mountedAt(at, n, GEOM));
    const next: Slots = assignSlots(slots, want, `t${f0}`);
    expect(next.filter(k => k != null && k !== `t${f0}`).sort()).toEqual(want.filter(k => k !== `t${f0}`).sort());
    slots.forEach((k, s) => {
      if (k != null && (want.includes(k) || k === `t${f0}`)) expect(next[s]).toBe(k); // it kept its slot
      if (k != null && next[s] == null) let_go++;
    });
    made += next.filter((k, s) => k != null && slots[s] == null).length;
    slots = next;
    f0 = f;
  }
  // 79 presses over 40 cards
  expect(made).toBeLessThanOrEqual(20);
  expect(let_go).toBeLessThanOrEqual(10);
});

test('a re-read that reorders the shelf keeps every card in its slot (Continue Watching)', () => {
  const s1 = assignSlots([], ['a', 'b', 'c', 'd']);
  const s2 = assignSlots(s1, ['c', 'a', 'b', 'd']);
  expect(s2).toEqual(s1);
  // one removed: its slot empties
  const s3 = assignSlots(s2, ['a', 'c', 'd']);
  expect(s3).toEqual(['a', null, 'c', 'd']);
  // one added fills the hole
  expect(assignSlots(s3, ['e', 'a', 'c', 'd'])).toEqual(['a', 'e', 'c', 'd']);
});

test('the focused card keeps its slot even when a late window leaves it out', () => {
  expect(assignSlots(['t0', 't1', 't2', 't3'], ['t4', 't5', 't6', 't7'], 't1')).toEqual(['t4', 't1', 't5', 't6', 't7']);
});
