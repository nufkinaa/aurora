// One search (src/useSearch.ts): when an answer is shown, and that nothing on the page is replaced by
// a question that is no longer asked.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockAsk = jest.fn();
const mockThink = jest.fn();
const mockStatus = jest.fn();
const mockMe = {current: {} as object};
jest.mock('../../src/api', () => ({
  api: {
    searchAll: (...a: unknown[]) => mockAsk(...a),
    aiStatus: () => mockStatus(),
    aiRecommend: (...a: unknown[]) => mockThink(...a),
    recentSearches: () => Promise.resolve({items: []}),
    addRecentSearch: (_: string, q: string) => Promise.resolve({items: [q]}),
    removeRecentSearch: () => Promise.resolve({}),
  },
}));
jest.mock('../../src/navSection', () => ({useMe: () => mockMe.current}));
jest.mock('../../src/telemetry', () => ({tmLap: () => {}, tmStart: () => {}}));
jest.mock('../../src/usage', () => ({track: () => {}}));

import {clearProfileCaches} from '../../src/profileScope';
import {useSearch} from '../../src/useSearch';

type Hook = ReturnType<typeof useSearch>;
let s: Hook;
const Probe = () => {
  s = useSearch('p1');
  return null;
};
const title = (key: string, tier: number) => ({key, id: key, title: key, type: 'movie', year: 2020, match: {tier, kind: 'title'}});
const answer = (results: object[], over: object = {}) => ({q: '', results, related: [], ...over});
// first what the server knows at once, then (`wait`) the catalogue's
const server = (now: object, later: object | null, slow = 2000) => mockAsk.mockImplementation((_q: string, o: {wait?: boolean}) => (o.wait ? new Promise(ok => setTimeout(() => ok(later), slow)) : Promise.resolve(now)));
const pass = (t: number) => act(async () => void (await jest.advanceTimersByTimeAsync(t)));
const type = async (q: string, o?: {sent?: boolean; voice?: boolean}) => act(async () => s.type(q, o));
const names = () => s.found && [s.found.finds.lead?.key ?? null, ...s.found.finds.list.map(i => i.key)];

let r: TestRenderer.ReactTestRenderer;
beforeEach(async () => {
  jest.useFakeTimers();
  mockAsk.mockReset();
  mockThink.mockReset();
  mockStatus.mockResolvedValue({enabled: true});
  mockMe.current = {};
  clearProfileCaches();
  await act(async () => {
    r = TestRenderer.create(<Probe />);
  });
});
afterEach(async () => {
  await act(async () => r.unmount());
  jest.useRealTimers();
});

test('what was typed is shown at once, and the catalogue only adds to it', async () => {
  server(answer([title('dune', 1000)], {pending: true}), answer([title('dune part two', 900), title('dune', 1000)]));
  await type('dune');
  expect([s.phase, mockAsk.mock.calls.length]).toEqual(['waiting', 1]); // (a letter may still come)
  await pass(260);
  expect([s.phase, names()]).toEqual(['shown', ['dune']]);
  await pass(2100);
  expect([names(), s.found!.note]).toEqual([['dune', 'dune part two'], null]);
});

test('the server is asked with every letter, and its answer is there when no other follows', async () => {
  mockAsk.mockImplementation((_q: string, o: {ahead?: boolean}) => new Promise(ok => setTimeout(() => ok(answer([title('dune', 1000)])), 90)));
  await type('dun');
  await pass(100);
  await type('dune');
  expect(mockAsk.mock.calls.map(([q, o]) => [q, o.ahead])).toEqual([['dun', true], ['dune', true]]);
  await pass(149);
  expect(s.phase).toBe('waiting'); // (a letter may still come)
  await pass(2);
  expect([s.phase, names(), mockAsk.mock.calls.length]).toEqual(['shown', ['dune'], 2]);
});

test('a letter ends the asks of the one before: they hold the few places a device has', async () => {
  const open = new Set<AbortSignal>();
  mockAsk.mockImplementation((_q: string, o: {wait?: boolean; signal: AbortSignal}) => {
    if (!o.wait) return Promise.resolve(answer([title('dune', 1000)], {pending: true}));
    open.add(o.signal);
    o.signal.addEventListener('abort', () => open.delete(o.signal));
    return new Promise(() => {}); // (a slow catalogue)
  });
  for (const q of ['dun', 'dune', 'dune p', 'dune pa', 'dune par']) {
    await type(q);
    await pass(1000);
  }
  expect([mockAsk.mock.calls.length, open.size]).toEqual([10, 1]);
  await act(async () => r.unmount());
  expect(open.size).toBe(0);
});

test('a space before the next word asks nothing again: the page stays, and the catalogue goes on looking', async () => {
  server(answer([title('breaking', 1000)], {pending: true}), answer([title('breaking', 1000), title('breaking bad', 900)]));
  await type('breaking');
  await pass(1200);
  await type('breaking ');
  expect([s.q, s.phase, mockAsk.mock.calls.length]).toEqual(['breaking ', 'shown', 2]);
  await pass(1100);
  expect([names(), mockAsk.mock.calls.length]).toEqual([['breaking', 'breaking bad'], 2]);
  await type('breaking b');
  expect([s.phase, mockAsk.mock.calls.length]).toEqual(['stale', 3]);
});

test('a weak answer waits a moment for the catalogue’s', async () => {
  server(answer([title('drifter', 500)], {pending: true}), answer([title('dune', 1000)]), 600);
  await type('dune');
  await pass(700);
  expect([s.phase, names()]).toEqual(['waiting', null]);
  await pass(300);
  expect(names()![0]).toBe('dune');
});

test('the last question is the one that is answered', async () => {
  server(answer([title('dune', 1000)]), null);
  await type('dune');
  await pass(260);
  mockAsk.mockImplementation(() => new Promise(ok => setTimeout(() => ok(answer([title('heat', 1000)])), 500)));
  await type('hea');
  await pass(300);
  expect([s.phase, names()]).toEqual(['stale', ['dune']]); // (what is there stays, dimmed)
  await type('heat');
  await type('');
  await pass(3000);
  expect([s.phase, s.found]).toEqual(['start', null]);
});

test('a sentence is asked of the recommender, but not for a child', async () => {
  server(answer([title('family', 480)]), null);
  mockThink.mockResolvedValue({items: [{id: 'paddington'}]});
  const q = 'something funny for the family';
  await type(q, {sent: true});
  await pass(50);
  expect(s.found!.films).toMatchObject({title: 'Movies like that', state: 'there', items: [{id: 'paddington'}]});
  expect(s.found!.note).toBeNull();
  mockMe.current = {kids: {maxAge: 7}};
  mockThink.mockClear();
  await type('something else funny for us', {sent: true});
  await pass(5000);
  expect([mockThink.mock.calls.length, s.found!.films, s.found!.note]).toEqual([0, null, 'none']);
});

test('a question that was sent off leaves at once: the films do not wait for the catalogue to have looked', async () => {
  server(answer([title('family', 480)], {pending: true}), answer([title('family', 480)]), 2000);
  mockThink.mockImplementation(() => new Promise(ok => setTimeout(() => ok({items: [{id: 'paddington'}]}), 2500)));
  await type('something funny for the family', {sent: true});
  await pass(2100);
  expect(s.found!.films).toMatchObject({state: 'asking'});
  await pass(500);
  expect(s.found!.films).toMatchObject({state: 'there', items: [{id: 'paddington'}]});
  expect([mockThink.mock.calls.length, s.found!.note]).toEqual([1, null]);
});

test('a sentence typed with a remote is one question, not one for every letter', async () => {
  server(answer([title('family', 480)]), null);
  mockThink.mockResolvedValue({items: [{id: 'paddington'}]});
  const q = 'something funny for the family';
  for (let n = 20; n <= q.length; n++) {
    await type(q.slice(0, n));
    await pass(2000);
  }
  expect([mockThink.mock.calls.length, s.found!.films?.state]).toEqual([0, 'asking']);
  await pass(1200);
  expect([mockThink.mock.calls.map(c => c[0]), s.found!.films?.state]).toEqual([[q], 'there']);
});

test('one question that got no answer does not end the sentences for the evening', async () => {
  server(answer([title('family', 480)]), null);
  mockThink.mockResolvedValue({items: [{id: 'paddington'}]});
  mockStatus.mockRejectedValue(new Error('the server is starting'));
  await type('something funny for the family', {sent: true});
  await pass(50);
  expect(s.found!.films).toBeNull();
  mockStatus.mockResolvedValue({enabled: true});
  await type('something funny for all of us', {sent: true});
  await pass(50);
  expect(s.found!.films).toMatchObject({state: 'there', items: [{id: 'paddington'}]});
});

test('a spoken sentence is asked whole', async () => {
  server(answer([title('family', 480)]), null);
  mockThink.mockResolvedValue({items: [{id: 'paddington'}]});
  const said = 'find me something funny for the whole family that is not too long and has no scary parts in it';
  await type(said, {sent: true, voice: true});
  await pass(50);
  expect([mockAsk.mock.calls[0][0], mockThink.mock.calls[0][0]]).toEqual([said, said]);
});

test('no answer from the server is said as that, never as "no results"', async () => {
  mockAsk.mockRejectedValue(new Error('down'));
  await type('dune', {sent: true});
  await pass(50);
  expect(s.found!.note).toBe('offline');
});
