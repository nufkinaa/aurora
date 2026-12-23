// A link from the launcher (a title of Aurora's row, a search of the TV's own) is opened once. The one that arrived
// last is what the activity "was opened with" from then on (MainActivity.onNewIntent), so whatever is mounted anew
// (another profile, children's mode) is handed it again.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const link = (id: string) => `aurora://open?a=play&d=${encodeURIComponent(JSON.stringify({id, title: 'X', type: 'movie'}))}`;
let mockInitial: string | null = null;
const mockListeners = new Set<(e: {url: string}) => void>();
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  Linking: {
    getInitialURL: () => Promise.resolve(mockInitial),
    addEventListener: (_: string, fn: (e: {url: string}) => void) => (mockListeners.add(fn), {remove: () => mockListeners.delete(fn)}),
  },
}));
const mockPushed: unknown[] = [];
jest.mock('../../src/rootNav', () => ({navRef: {isReady: () => true}, currentRouteName: () => 'Home', pushScreen: (_: string, p: {q: string}) => void mockPushed.push(p.q)}));
jest.mock('../../src/voice', () => ({...jest.requireActual('../../src/voice'), captureVoiceKey: () => () => {}}));

import {noteAppRun, useHomeScreenLinks} from '../../src/homeScreen';
import {wireVoiceKey} from '../../src/voiceKey';

const opened: string[] = [];
const open = (_: string, item: {id: string}) => void opened.push(item.id);
const Home = () => (useHomeScreenLinks(open), null);
// (Android: the newest intent is the activity's own, and is told to whoever listens)
const pick = (url: string) => {
  mockInitial = url;
  act(() => [...mockListeners].forEach(f => f({url})));
};
const pass = () => act(async () => void (await jest.advanceTimersByTimeAsync(400)));
const mount = async () => {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => void (r = TestRenderer.create(<Home />)));
  await pass();
  return r;
};

beforeEach(() => {
  jest.useFakeTimers();
  mockInitial = null;
  opened.length = mockPushed.length = 0;
  noteAppRun();
});

test('a title picked while Home is up is not opened again by the next person\'s Home', async () => {
  const mine = await mount();
  pick(link('a1'));
  expect(opened).toEqual(['a1']);
  act(() => mine.unmount());
  const theirs = await mount();
  expect(opened).toEqual(['a1']);
  act(() => theirs.unmount());
});

test('a title picked while the faces are up is opened when somebody is in', async () => {
  pick(link('a2'));
  const mine = await mount();
  expect(opened).toEqual(['a2']);
  act(() => mine.unmount());
});

test('a search of the TV\'s own opens Search once, not again when somebody else comes in', async () => {
  mockInitial = 'aurora://search?q=dune';
  const off = wireVoiceKey();
  await pass();
  expect(mockPushed).toEqual(['dune']);
  off();
  const offTwo = wireVoiceKey();
  await pass();
  expect(mockPushed).toEqual(['dune']);
  pick('aurora://search?q=dune'); // (asked for again, it is opened again)
  expect(mockPushed).toEqual(['dune', 'dune']);
  offTwo();
});
