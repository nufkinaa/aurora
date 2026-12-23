// The suggestion Home shows large (useSuggestion.ts): another one leads every visit, the one somebody looks at
// stays, and what they have begun, finished or put away is not suggested any more.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';

let mockGen = 0;
const mockSaid: object[] = [];
let mockApp = (_: string) => {};
const mockToasts: {text: string; action?: {onPress: () => void}}[] = [];
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  AppState: {currentState: 'active', addEventListener: (_: string, fn: (s: string) => void) => ((mockApp = fn), {remove: () => {}})},
}));
jest.mock('../../src/api', () => ({api: {tasteAnswer: async (_: string, body: object) => void mockSaid.push(body)}, historyGeneration: () => mockGen}));
jest.mock('../../src/overlay', () => ({overlayOpen: () => false}));
jest.mock('../../src/perfTier', () => ({readsAloud: async () => false}));
jest.mock('../../src/usage', () => ({track: () => {}}));
jest.mock('../../src/toast', () => ({showToast: (text: string, _?: number, action?: {onPress: () => void}) => void mockToasts.push({text, action})}));

import {ledOf, readLed} from '../../src/led';
import {useSuggestion} from '../../src/useSuggestion';

const film = (id: string, more: object = {}) => ({id, imdbId: `tt-${id}`, title: id, type: 'movie', source: 'downloaded', why: 'Because', ...more}) as any;
const home = (hero: string, watching = '') => ({hero: hero.split('').map(i => film(i)), rows: watching ? [{id: 'continue', title: '', items: watching.split('').map(i => film(i))}] : []}) as any;
let api: ReturnType<typeof useSuggestion>;
let seq = 0;
let who = '';
const audience = {current: 'all' as string | null};
const events: string[] = [];
const Page = ({data, live = true}: {data: any; live?: boolean}) => {
  api = useSuggestion({profileId: who, data, audience, live, may: () => true, soon: i => void events.push(`soon ${i.id}`), played: () => void events.push('played'), again: left => void events.push(`again ${left}`)});
  return null;
};
const on = () => api.lead.get()?.id ?? null;
const open = async (data: any) => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => void (tree = TestRenderer.create(<Page data={data} />)));
  return tree;
};
const show = (tree: TestRenderer.ReactTestRenderer, data: any, live = true) => act(async () => tree.update(<Page data={data} live={live} />));
const wait = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  jest.useFakeTimers();
  who = `p${++seq}`;
  audience.current = 'all';
  mockGen = 0;
  mockSaid.length = mockToasts.length = events.length = 0;
});
afterEach(() => jest.useRealTimers());

test('another one leads every visit, and its picture is there before it does', async () => {
  const seen: (string | null)[] = [];
  for (let n = 0; n < 4; n++) {
    const tree = await open(home('abc'));
    seen.push(on());
    await wait(1600);
    await act(async () => tree.unmount());
  }
  expect(seen).toEqual(['a', 'b', 'c', 'a']);
  expect(events).toEqual(['soon b', 'soon c', 'soon a', 'soon b']);
  expect(ledOf(who)).toBe('a');
  expect(await AsyncStorage.getItem(`aurora.homeLed.${who}`)).toBe('a');
});

test('the box remembers it: read before Home is made', async () => {
  await AsyncStorage.setItem(`aurora.homeLed.${who}`, 'b');
  await readLed(who);
  await open(home('abc'));
  expect(on()).toBe('c');
});

test('left alone it goes on through them; the one on show when Home is left is there when it comes back', async () => {
  const tree = await open(home('abc'));
  await wait(10_000);
  expect(on()).toBe('b');
  api.stop();
  await show(tree, home('abc'), false);
  await wait(60_000);
  await show(tree, home('abc'));
  expect(on()).toBe('b');
});

test('tomorrow\'s answer comes while they look: the picture stays; begun on the phone meanwhile: it goes', async () => {
  const tree = await open(home('abc'));
  await show(tree, home('vwxyz'));
  expect(on()).toBe('a');
  await show(tree, home('vwxyz', 'a'));
  expect(on()).toBe('v');
});

test('back from its page, where it was marked as watched: what the answer leaves out is gone, its neighbour stands there', async () => {
  const tree = await open(home('abc'));
  await show(tree, home('abc'), false);
  await wait(60_000);
  await show(tree, home('abc'));
  expect(on()).toBe('a');
  await show(tree, home('xbc'));
  expect(on()).toBe('b');
});

test('an older server draws others every time it is asked: back from a page the one they left still stands', async () => {
  const old = (s: string) => ({...home(s), hero: home(s).hero.map((i: any) => ({...i, why: undefined}))});
  const tree = await open(old('abc'));
  await show(tree, old('abc'), false);
  await show(tree, old('abc'));
  await show(tree, old('xyz'));
  expect(on()).toBe('a');
});

test('children mode went on: nothing of the grown-up\'s stays', async () => {
  const tree = await open(home('abc'));
  audience.current = 'kids:7';
  await show(tree, home('klm'));
  expect(on()).toBe('k');
});

test('played from here: back on Home the next one stands there at once, before any answer', async () => {
  const data = home('abc');
  const tree = await open(data);
  api.plays(film('a'));
  await show(tree, data, false);
  mockGen++;
  await show(tree, data);
  expect([on(), events.includes('played')]).toEqual(['b', true]);
  // Play was pressed and nothing came of it: it is still suggested
  api.plays(film('b'));
  await show(tree, data, false);
  await show(tree, data);
  expect(on()).toBe('b');
});

test('away for half an hour: it is a new visit, and says whether Aurora itself was left', async () => {
  const data = home('abc');
  const tree = await open(data);
  await act(async () => mockApp('background'));
  await wait(31 * 60_000);
  await act(async () => mockApp('active'));
  expect([on(), events.pop()]).toEqual(['b', 'again true']);
  await show(tree, data, false);
  await wait(31 * 60_000);
  await show(tree, data);
  expect([on(), events.pop()]).toEqual(['c', 'again false']);
  await act(async () => mockApp('background'));
  await wait(60_000);
  await act(async () => mockApp('active'));
  expect(on()).toBe('c');
});

test('Not for me: said to the server, the next one stands there; Undo brings it back', async () => {
  const data = home('abc');
  const tree = await open(data);
  await act(async () => api.dismiss(film('a')));
  expect(mockSaid).toEqual([{imdbId: 'tt-a', id: 'a', title: 'a', verdict: 'nope'}]);
  expect(on()).toBe('b');
  api.another();
  api.another();
  expect(on()).toBe('b');
  await act(async () => mockToasts[0].action!.onPress());
  expect([on(), (mockSaid[1] as any).verdict]).toEqual(['a', null]);
  api.another(-1); // (a finger drawn the other way)
  expect(on()).toBe('c');
  expect(api.others()).toBe(true);
  await show(tree, home('c'));
  expect(api.others()).toBe(false);
});
