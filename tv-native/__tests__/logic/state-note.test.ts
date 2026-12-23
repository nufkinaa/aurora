// The profile's state the app keeps (api.ts lastState / stateIfFresh): a
// position the player saves is written into it, not a reason to forget it all
// (streaming round 2: the next episode's player starts from it without asking
// again; the same title opened again resumes where it was just left).
import {api, setActiveProfile, setBaseUrl} from '../../src/api';
import {resumePoint} from '../../src/episodeRules';
import {queue, resetXhr, sent} from './fake-xhr';

const ok = (body: unknown = {}) => ({status: 200, body: JSON.stringify(body)});

beforeEach(() => {
  resetXhr();
  setBaseUrl('http://tv.test');
  setActiveProfile('p1');
  api.forgetState();
});

test('a saved position lands in the kept state: one row changes, the rest stay', async () => {
  queue(ok({progress: {e1: {position: 100, duration: 2400}, e2: {position: 600, duration: 2400, finished: false}}}));
  await api.state('p1');
  api.noteProgress('p1', 'e1', 2390, 2400);
  const st = api.stateIfFresh('p1', 30000)!;
  expect(st.progress.e1).toMatchObject({position: 2390, duration: 2400});
  expect(st.progress.e2).toEqual({position: 600, duration: 2400, finished: false});
  // the next episode resumes from the kept answer, with no new request
  expect(resumePoint(st.progress.e2, 2400)).toBe(596);
  expect(sent).toHaveLength(1);
  // and the one just left is past its end rule: no resume there
  expect(resumePoint(st.progress.e1, 2400)).toBeNull();
});

test('another profile, or nothing kept: nothing is written', async () => {
  api.noteProgress('p1', 'e1', 50, 100);
  expect(api.stateIfFresh('p1', 30000)).toBeNull();
  queue(ok({progress: {}}));
  await api.state('p2');
  api.noteProgress('p1', 'e1', 50, 100);
  expect(api.stateIfFresh('p2', 30000)!.progress).toEqual({});
});

test('a new row is added', async () => {
  queue(ok({progress: {}}));
  await api.state('p1');
  api.noteProgress('p1', 'm1', 300, 6000);
  expect(resumePoint(api.stateIfFresh('p1', 30000)!.progress.m1, 6000)).toBe(296);
});

test('a film seen long ago and begun again goes on where it was left, not from the beginning', async () => {
  queue(ok({progress: {m1: {position: 5900, duration: 6000, finished: true}}}));
  await api.state('p1');
  api.noteProgress('p1', 'm1', 1200, 6000);
  expect(resumePoint(api.stateKept('p1')!.progress.m1, 6000)).toBe(1196);
  api.noteProgress('p1', 'm1', 5900, 6000);
  expect(api.stateKept('p1')!.progress.m1.finished).toBe(true);
});

test('an episode left in its credits stays seen: the server knows where they begin', async () => {
  queue(ok({progress: {e1: {position: 2680, duration: 2880, finished: true}}}));
  await api.state('p1'); // (read as the credits came, for the next episode)
  api.noteProgress('p1', 'e1', 2690, 2880);
  expect(api.stateKept('p1')!.progress.e1).toMatchObject({position: 2690, finished: true});
});

// Back out of the film right after a seek: its last save and the page's read of the history leave together.
const place = (st: {progress: Record<string, {position: number}>} | null) => st?.progress.m1?.position;
const at = (position: number) => ok({progress: {m1: {position, duration: 6000}}});
const left = () => {
  api.noteProgress('p1', 'm1', 2400, 6000);
  return api.saveProgress('p1', 'm1', 2400, 6000);
};
const ways = () => sent.map(s => s.method).join(' ');

test('the history is read after the save that is on its way, not beside it', async () => {
  queue(ok(), at(2400));
  const saved = left();
  const read = api.state('p1');
  expect(ways()).toBe('POST');
  await saved;
  expect(place(await read)).toBe(2400);
  expect(ways()).toBe('POST GET');
});

test('an answer that set out before a save is not where the film goes on from', async () => {
  queue(at(100));
  await api.state('p1');
  queue(at(100), ok());
  const read = api.state('p1');
  await Promise.all([left(), read]);
  expect(place(api.stateIfFresh('p1', 30000))).toBe(2400);
});

test('asked by two at once it is carried once; not after a write in between', async () => {
  queue(at(100), ok(), at(2400));
  const page = api.state('p1');
  expect(api.state('p1', 'm1')).toBe(page);
  const saved = left();
  const player = api.state('p1', 'm1');
  await Promise.all([page, saved]);
  expect(place(await player)).toBe(2400);
  expect(ways()).toBe('GET POST GET');
});

test('watched on the phone while this page still reads: read again, and the older answer is not kept', async () => {
  queue(at(100), at(2400));
  const page = api.state('p1');
  api.stateElsewhere();
  const after = api.state('p1');
  expect(after).not.toBe(page);
  expect(place(await after)).toBe(2400);
  await page;
  expect(place(api.stateIfFresh('p1', 30000))).toBe(2400);
  // and what was read before it is a guess at the place, no more
  api.stateElsewhere();
  expect(api.stateIfFresh('p1', 30000)).toBeNull();
  expect(place(api.stateKept('p1'))).toBe(2400);
});

test('the next episode does not wait for the last save of the one before it', async () => {
  queue(ok(), at(0), at(2400));
  const saved = left();
  const read = api.state('p1', 'e2');
  expect(ways()).toBe('POST GET');
  expect(api.state('p1')).not.toBe(read); // (a page wants it with the save)
  await Promise.all([saved, read]);
});

// The server was starting again as they left (a 502): the last save goes once more 2 and 8 s later.
const GONE = {status: 502, body: 'Bad Gateway'};
const posts = () => sent.filter(s => s.method === 'POST').map(s => JSON.parse(String(s.body)));
const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const onTheClock = (run: () => Promise<void>) => async () => {
  jest.useFakeTimers();
  try {
    await run();
  } finally {
    jest.useRealTimers();
  }
};

test('a last save that did not arrive goes before the history is read, not seconds after it', onTheClock(async () => {
  queue(GONE, ok(), at(2400));
  left();
  await wait(100);
  const read = api.state('p1');
  await wait(100);
  expect(ways()).toBe('POST POST GET');
  expect(place(await read)).toBe(2400);
  expect(place(api.stateIfFresh('p1', 30000))).toBe(2400);
  expect(posts()[1]).toMatchObject({itemId: 'm1', position: 2400, at: expect.any(Number), sentAt: expect.any(Number)});
}));

test('pages that ask while the server is away do not use up its tries', onTheClock(async () => {
  queue(GONE, GONE, GONE, GONE, GONE, ok());
  left();
  for (let i = 0; i < 2; i++) {
    await wait(100);
    api.state('p1').catch(() => {});
  }
  await wait(3000);
  expect(ways()).toBe('POST POST GET POST GET POST');
}));

test('a server that was away for longer hears where the film was left when it is back, once', onTheClock(async () => {
  queue(GONE, GONE, GONE);
  const lost = left().catch(e => e.status);
  await wait(20000);
  expect(await lost).toBe(0); // (a proxy with nobody behind it)
  queue(ok(), ok({rows: []}), at(2400));
  api.home('p1');
  await wait(100);
  expect(ways()).toBe('POST POST POST POST GET');
  const {at: when, sentAt} = posts()[3];
  expect(sentAt - when).toBeGreaterThanOrEqual(20000); // (the server: watched that long ago)
  api.state('p1');
  await wait(100);
  expect(ways()).toBe('POST POST POST POST GET GET');
}));

test('it goes only as the one who watched it, and never again once it is refused', onTheClock(async () => {
  queue(GONE, GONE, GONE);
  left().catch(() => {});
  await wait(20000);
  setActiveProfile('p2');
  queue(ok({progress: {}}));
  api.state('p2');
  await wait(100);
  expect(ways()).toBe('POST POST POST GET');
  setActiveProfile('p1');
  queue({status: 403, body: '{}'}, at(100), at(100));
  api.state('p1');
  await wait(100);
  api.state('p1');
  await wait(100);
  expect(ways()).toBe('POST POST POST GET POST GET GET');
}));

const BY_HAND: [string, () => Promise<unknown>][] = [
  ['marked as watched or not', () => api.markWatched('p1', [{itemId: 'm1', watched: false, duration: 6000}])],
  ['taken off Continue Watching', () => api.clearProgress('p1', 'm1')],
  ['taken out of what was watched', () => api.forgetHistory('p1', 'm1')],
];
test.each(BY_HAND.slice(0, 2))('%s: a save that waited to go again does not bring the film back', (_, write) => onTheClock(async () => {
  queue(GONE, ok());
  left().catch(() => {});
  await wait(100);
  write();
  await wait(20000);
  expect(sent).toHaveLength(2);
})());

test.each(BY_HAND)('%s: a film started right after asks the server for its place', async (_, write) => {
  queue(at(2400), ok());
  await api.state('p1');
  await write();
  expect(api.stateIfFresh('p1', 30000)).toBeNull();
  expect(api.stateKept('p1')).toBeNull();
});

test.each([
  ['put back on Continue Watching (Undo)', {undo: true, at: 1000}],
  ['watched with no server and told later', {at: 1000, sentAt: 2000}],
])('%s: the film goes on from there, not from the beginning', async (_, how) => {
  queue(ok({progress: {}}), ok(), at(2400));
  await api.state('p1'); // (a finger was on a card meanwhile)
  await api.saveProgress('p1', 'm1', 2400, 6000, undefined, how);
  expect(api.stateIfFresh('p1', 30000)).toBeNull();
  expect(place(await api.state('p1', 'm1'))).toBe(2400);
});

test('a title left days ago and watched again just now was left just now', async () => {
  queue(ok({progress: {m1: {position: 100, duration: 6000, updatedAt: Date.now() - 3 * 86400000}}}));
  await api.state('p1');
  api.noteProgress('p1', 'm1', 300, 6000);
  expect(resumePoint(api.stateIfFresh('p1', 30000)!.progress.m1, 6000)).toBe(296);
});

test('what one thought of a film is in the answer after it, also when a read from before it is still on its way', async () => {
  queue({...ok({progress: {}, ratings: {}}), after: 60}, ok({ratings: {tt1: 5}}), ok({progress: {}, ratings: {tt1: 5}}));
  const before = api.state('p1');
  await api.rate('p1', 'tt1', 5);
  expect((await api.state('p1')).ratings).toEqual({tt1: 5});
  await before;
  expect((api.stateIfFresh('p1', 30000) as {ratings?: object} | null)?.ratings).toEqual({tt1: 5});
});
