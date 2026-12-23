// A title's page that stands open (src/title/useTitle.ts) while an episode is watched on another device:
// Play goes on after it, also when the television slept and its line was down.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockHear = new Map<string, Set<(d: object) => void>>();
const mockSeen: Record<string, object> = {};
let mockReads = 0;
jest.mock('../../src/realtime', () => ({
  isOpen: () => true,
  onMessage: (type: string, fn: (d: object) => void) => {
    const all = mockHear.get(type) || new Set();
    mockHear.set(type, all.add(fn));
    return () => all.delete(fn);
  },
}));
jest.mock('../../src/api', () => ({
  forgetMemo: () => {},
  api: {
    stateKept: () => null,
    state: async () => (mockReads++, {progress: {...mockSeen}}),
    torrentsOff: async () => false,
    item: async () => ({id: 'show', type: 'show', title: 'Silo', imdbId: 'tt1', seasons: [{number: 1, episodes: [1, 2, 3, 4].map(n => ({id: `e${n}`, season: 1, episode: n, title: `${n}`}))}]}),
    shelf: async () => [],
    discoverMeta: async () => ({type: 'series', title: 'Silo', seasons: []}),
    myDownloads: async () => [],
    serverInfo: async () => ({}),
  },
}));
jest.mock('../../src/navSection', () => ({useMe: () => null}));
jest.mock('../../src/toast', () => ({showToast: () => {}}));

import {placeIn} from '../../src/title/data';
import {useTitle} from '../../src/title/useTitle';

const CARD = {id: 'show', type: 'show', title: 'Silo', imdbId: 'tt1', source: 'downloaded'} as never;
let next: number | undefined;
const Page = ({live}: {live: boolean}) => {
  const {t, state} = useTitle(CARD, 'p1', live, () => {});
  next = placeIn(t, state).ep?.episode;
  return null;
};
const watched = (n: number) => (mockSeen[`e${n}`] = {finished: true, position: 100, duration: 100, updatedAt: n * 1000});
const say = (type: string, d: object = {}) => act(async () => mockHear.get(type)?.forEach(fn => fn(d)));

test('Play on an open page follows what was watched on another device', async () => {
  let r!: TestRenderer.ReactTestRenderer;
  watched(1);
  await act(async () => void (r = TestRenderer.create(<Page live />)));
  expect(next).toBe(2);

  watched(2); // on the phone
  await say('home_moved', {profile: 'p1'});
  expect(next).toBe(3);

  watched(3); // while the television slept: its line comes back
  await say('welcome');
  expect(next).toBe(4);

  // another person's, or under another page: nothing is read
  const reads = mockReads;
  await say('home_moved', {profile: 'p2'});
  await act(async () => r.update(<Page live={false} />));
  await say('home_moved', {profile: 'p1'});
  expect(mockReads).toBe(reads);
  await act(async () => r.unmount());
});
