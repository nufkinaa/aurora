// How long Home's first trailer waits for the box to be judged (perfTier.ts): a smooth one is known within a second.
export {};
const at = {step: 16, now: 0, queue: [] as ((t: number) => void)[]};
(globalThis as any).requestAnimationFrame = (fn: (t: number) => void) => at.queue.push(fn);
const frames = (n: number, ms = 16) => {
  for (let i = 0; i < n; i++) {
    at.now += ms;
    for (const fn of at.queue.splice(0)) fn(at.now);
  }
};
const box = (): typeof import('../../src/perfTier') => {
  at.queue.length = 0;
  let m!: typeof import('../../src/perfTier');
  jest.isolateModules(() => void (m = require('../../src/perfTier')));
  return m;
};
jest.mock('../../src/usage', () => ({track: () => {}}));

test('a smooth second is enough, and the long measure is left out', () => {
  const p = box();
  p.glance();
  frames(40);
  expect(p.measured()).toBe(false);
  frames(25);
  expect(p.measured()).toBe(true);
  p.measureOnce();
  expect(at.queue.length).toBe(0);
  expect(p.isLite()).toBe(false);
});

test('a second with slow frames says nothing: the next one may, else the long measure decides, as before', () => {
  const p = box();
  p.glance();
  frames(50);
  frames(12, 60);
  expect(p.measured()).toBe(false);
  frames(62);
  expect(p.measured()).toBe(true);
  const weak = box();
  weak.glance();
  frames(400, 50);
  expect(weak.measured()).toBe(false);
  expect(at.queue.length).toBe(0); // (three looks and no more)
  weak.measureOnce();
  frames(152, 50);
  expect(weak.isLite()).toBe(true);
});

test('Home is left: the smooth frames of another page say nothing of this box', () => {
  const p = box();
  const enough = p.glance();
  frames(30, 50);
  enough();
  frames(200);
  expect(p.measured()).toBe(false);
  expect(at.queue.length).toBe(0);
});

test('the long measure begins: the quick look is over', () => {
  const p = box();
  p.glance();
  frames(30, 30);
  p.measureOnce();
  frames(100, 30);
  expect(p.measured()).toBe(false);
  frames(60, 30);
  expect(p.measured()).toBe(true);
  expect(p.isLite()).toBe(false);
});
