// Numbers that roll in: the wheels are the website's (public/js/play/count.js). And the bar between two stars.
import * as count from '../../src/play/count';
import {lineBox} from '../../src/play/wrapped/story';
import {loadWeb} from './web-twin';

const web = {count: loadWeb('play/count.js', {rand: loadWeb('play/motion.js').rand, reduced: () => false, tween: () => {}, EASE: {}, clamp: (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))})};

describe('numbers that arrive', () => {
  test('wheelPlan: the website’s', () => {
    for (const text of ['0', '7', '24', '136', '1,204', '2.5', '3:41', 'abc', '']) {
      for (const laps of [undefined, 0, 1, 3]) {
        expect(count.wheelPlan(text, laps as number)).toEqual(web.count.wheelPlan(text, laps));
      }
    }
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
