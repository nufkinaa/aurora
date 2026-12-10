// A scrolling page keeps its FOCUSED row inside the TV's safe area
// (src/keepInView.ts): Android alone leaves it flush on the screen's edge.
import {keepInViewTarget} from '../../src/keepInView';

const VIEW = 540; // the panel, dp
const TOP = 44;
const BOTTOM = 30;
const at = (cur: number, y: number, h = 48) => keepInViewTarget(cur, y, h, VIEW, TOP, BOTTOM);

test('a row inside the margins scrolls nothing', () => {
  expect(at(0, 100)).toBeNull();
  expect(at(300, 400)).toBeNull();
  // exactly on the margins is still inside
  expect(at(0, VIEW - BOTTOM - 48)).toBeNull();
  expect(at(200, 200 + TOP)).toBeNull();
});

test('going down: the row comes to rest the bottom margin above the edge', () => {
  // a row whose foot is at 600: 600 + 30 - 540 = 90
  expect(at(0, 552)).toBe(90);
  // Android has already brought it "just into view" (foot on the edge): still 30 more
  expect(at(60, 552)).toBe(90);
});

test('going up: the row comes to rest the top margin below the edge', () => {
  expect(at(500, 300)).toBe(300 - TOP);
  // Android's "just into view" (head on the edge) is not enough either
  expect(at(300, 300)).toBe(256);
});

test('never above the top of the page', () => {
  expect(at(120, 20)).toBe(0);
  expect(at(0, 20)).toBeNull();
});

test('a box taller than the room between the margins shows its head', () => {
  const tall = VIEW; // cannot fit
  expect(keepInViewTarget(0, 700, tall, VIEW, TOP, BOTTOM)).toBe(700 - TOP);
  // already there: nothing to do
  expect(keepInViewTarget(700 - TOP, 700, tall, VIEW, TOP, BOTTOM)).toBeNull();
});
