// Numbers that roll in: which wheels, how far each turns, and when it lands. And the bar between two stars.
import * as count from '../../src/play/count';
import {lineBox} from '../../src/play/wrapped/story';

describe('numbers that arrive', () => {
  test('wheelPlan: a wheel for every digit, and what stands between them stays still', () => {
    expect(count.wheelPlan('1,204').map(w => ('char' in w ? w.char : w.digit))).toEqual([1, ',', 2, 0, 4]);
    expect(count.wheelPlan(24)).toEqual([
      {digit: 2, steps: 12},
      {digit: 4, steps: 24},
    ]);
  });

  test('wheelMs: the leftmost wheel lands first, the last one takes the whole time', () => {
    expect(count.wheelMs(1600, 0, 3)).toBe(992);
    expect(count.wheelMs(1600, 2, 3)).toBe(1600);
    expect(count.wheelMs(1600, 0, 1)).toBe(1600);
  });
});

test('lineBox: the bar between two stars', () => {
  const b = lineBox({x: 0, y: 0}, {x: 30, y: 40});
  expect(b.len).toBeCloseTo(50, 6);
  expect(b.cx).toBe(15);
  expect(b.cy).toBe(20);
  expect(b.deg).toBeCloseTo(53.13, 2);
  expect(lineBox({x: 10, y: 5}, {x: 0, y: 5}).deg).toBeCloseTo(180, 6);
});
