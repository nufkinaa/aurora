// The words that say a card can be held: once per TV, at rest, never to somebody who knows.
const load = (stored: string | null) => {
  jest.resetModules();
  const said: string[] = [];
  const kept: string[] = [];
  jest.doMock('../../src/toast', () => ({showToast: (t: string) => said.push(t)}));
  jest.doMock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {getItem: () => Promise.resolve(stored), setItem: (_: string, v: string) => Promise.resolve(void kept.push(v))},
  }));
  const settle = require('../../src/settle');
  return {...require('../../src/holdHint'), noteMove: settle.noteMove, said, kept};
};
const rest = async (ms: number) => {
  jest.advanceTimersByTime(ms);
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('said when the remote rests on a card, not while it walks, and once', async () => {
  const h = load(null);
  h.cardFocused();
  await rest(2000);
  h.noteMove();
  h.cardFocused();
  await rest(2000);
  expect(h.said).toEqual([]);
  await rest(1200);
  expect(h.said).toEqual(['Hold OK on a picture for more']);
  expect(h.kept).toEqual(['1']);
  h.cardFocused();
  await rest(9000);
  expect(h.said).toHaveLength(1);
});
test('not to a TV that was told, nor to somebody who held a card first', async () => {
  const told = load('1');
  told.cardFocused();
  await rest(5000);
  expect(told.said).toEqual([]);
  const found = load(null);
  found.cardFocused();
  found.holdKnown();
  await rest(5000);
  expect(found.said).toEqual([]);
});
test('not where there is no card: a film opened within the three seconds; it waits for the next card', async () => {
  const h = load(null);
  h.cardFocused();
  await rest(1000);
  h.noteMove(); // OK on the card: the title page, its Play has the focus
  await rest(9000);
  expect(h.said).toEqual([]);
  expect(h.kept).toEqual([]);
  h.noteMove();
  h.cardFocused();
  await rest(3100);
  expect(h.said).toEqual(['Hold OK on a picture for more']);
});
