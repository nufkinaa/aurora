// The suggestion Home shows large (useSuggestion.ts): another one leads every visit, the one somebody looks at
// stays, and what they have begun, finished or put away is not suggested any more.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';

const mockSaid: object[] = [];
let mockApp = (_: string) => {};
const mockToasts: {text: string; action?: {onPress: () => void}}[] = [];
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  AppState: {currentState: 'active', addEventListener: (_: string, fn: (s: string) => void) => ((mockApp = fn), {remove: () => {}})},
}));
jest.mock('../../src/api', () => ({api: {tasteAnswer: async (_: string, body: object) => void mockSaid.push(body)}}));
jest.mock('../../src/overlay', () => ({overlayOpen: () => false}));
jest.mock('../../src/perfTier', () => ({readsAloud: async () => false}));
jest.mock('../../src/usage', () => ({track: () => {}}));
jest.mock('../../src/toast', () => ({
  showToast: (text: string) => void mockToasts.push({text}),
  showUndo: (text: string, back: () => void) => {
    mockToasts.push({text, action: {onPress: back}});
    return {undo: back};
  },
}));

import {makeLead} from '../../src/lead';
import {ledOf, readLed} from '../../src/led';
import {notePlayed} from '../../src/playedHere';
import {clearProfileCaches} from '../../src/profileScope';
import {useSuggestion} from '../../src/useSuggestion';

const film = (id: string, more: object = {}) => ({id, imdbId: `tt-${id}`, title: id, type: 'movie', source: 'downloaded', why: 'Because', ...more}) as any;
const home = (hero: string, watching = '') => ({hero: hero.split('').map(i => film(i)), rows: watching ? [{id: 'continue', title: '', items: watching.split('').map(i => film(i))}] : []}) as any;
let api: ReturnType<typeof useSuggestion>;
let seq = 0;
let who = '';
const audience = {current: 'all' as string | null};
const asOf = {current: 0};
let card: any;
const events: string[] = [];
const Page = ({data, live = true}: {data: any; live?: boolean}) => {
  api = useSuggestion({profileId: who, data, audience, asOf, live, may: () => true, soon: i => void events.push(`soon ${i.id}`), played: i => void (card = i), began: () => void events.push('began'), again: left => void events.push(`again ${left}`)});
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
  clearProfileCaches();
  audience.current = 'all';
  asOf.current = 0;
  card = null;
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

describe('played from here, and back', () => {
  const back = async (copy: string, stops: () => void) => {
    const data = home('abc');
    const tree = await open(data);
    api.plays(film('a'), copy);
    await show(tree, data, false);
    await wait(60_000);
    stops();
    await show(tree, data);
  };
  test('the next one stands there at once, and what they saw a part of is handed to Continue Watching', async () => {
    await back('file-a', () => notePlayed('file-a', 600, 6000));
    expect(on()).toBe('b');
    expect(card).toMatchObject({id: 'file-a', imdbId: 'tt-a', title: 'a', progress: {position: 600, duration: 6000}});
    expect(card.why).toBeUndefined();
  });
  test.each([
    ['', () => notePlayed('a', 5900, 6000)],
    [', which is where its credits begin', () => notePlayed('a', 5400, 6000, 5390)],
    [', and into the next film', () => (notePlayed('a', 5900, 6000), notePlayed('other', 600, 6000))],
  ])('seen to its end%s: it goes, and there is nothing to go on with', async (_, stops) => {
    await back('a', stops);
    expect([on(), card]).toEqual(['b', null]);
  });
  test.each([
    ['nothing came of it', () => {}],
    ['stopped in its first seconds', () => notePlayed('a', 6, 6000)],
    ['something else was played on the way', () => notePlayed('other', 600, 6000)],
  ])('%s: it is still suggested', async (_, stops) => {
    await back('a', stops);
    expect([on(), card]).toEqual(['a', null]);
  });
});

test('marked as watched in its own menu: the answer that knows of it leaves it out, and it goes', async () => {
  const tree = await open(home('abc'));
  await wait(60_000);
  asOf.current = 1;
  await show(tree, home('xbc'));
  expect(on()).toBe('b');
  await show(tree, home('vwx')); // (tomorrow's: nothing was watched since)
  expect(on()).toBe('b');
});

test('the first answer of the day is not about anything done here: what stands there stays', async () => {
  asOf.current = 7;
  const tree = await open(home('abc'));
  await wait(2000);
  await show(tree, home('vwx'));
  expect(on()).toBe('a');
});

test('just back, and the answer has it in Continue Watching: Home hears of it; later on it does not', async () => {
  const tree = await open(home('abc'));
  await show(tree, home('abc'), false);
  await wait(600_000);
  await show(tree, home('abc'));
  await wait(3000);
  await show(tree, home('bc', 'a'));
  expect([on(), events.filter(e => e === 'began')]).toEqual(['b', ['began']]);
  await wait(60_000);
  await show(tree, home('c', 'ab')); // (watched on a phone meanwhile)
  expect([on(), events.filter(e => e === 'began').length]).toEqual(['c', 1]);
});

test('a press in the very moment it changed was meant for the title that stood there', () => {
  jest.setSystemTime(1_000_000);
  const [a, b] = [film('a'), film('b')];
  const lead = makeLead();
  lead.put(a);
  expect(lead.meant(a)).toBe(a);
  jest.setSystemTime(1_010_000);
  lead.set(b);
  expect(lead.meant(b)).toBe(a);
  jest.setSystemTime(1_010_500);
  expect(lead.meant(b)).toBe(b);
  // the same title, drawn anew
  const anew = film('b');
  lead.set(anew);
  expect(lead.meant(anew)).toBe(anew);
  // one they asked for themselves: they press what they see
  lead.set(a, true);
  expect(lead.meant(a)).toBe(a);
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
