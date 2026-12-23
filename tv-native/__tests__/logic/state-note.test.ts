// The profile's state the app keeps (api.ts lastState / stateIfFresh): a
// position the player saves is written into it, not a reason to forget it all
// (streaming round 2: the next episode's player starts from it without asking
// again; the same title opened again resumes where it was just left).
import {api, setBaseUrl} from '../../src/api';
import {resumePoint} from '../../src/episodeRules';
import {queue, resetXhr, sent} from './fake-xhr';

const ok = (body: unknown = {}) => ({status: 200, body: JSON.stringify(body)});

beforeEach(() => {
  resetXhr();
  setBaseUrl('http://tv.test');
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

test('the next episode does not wait for the last save of the one before it', async () => {
  queue(ok(), at(0), at(2400));
  const saved = left();
  const read = api.state('p1', 'e2');
  expect(ways()).toBe('POST GET');
  expect(api.state('p1')).not.toBe(read); // (a page wants it with the save)
  await Promise.all([saved, read]);
});

test.each([
  ['marked as watched or not', () => api.markWatched('p1', [{itemId: 'm1', watched: false, duration: 6000}])],
  ['taken off Continue Watching', () => api.clearProgress('p1', 'm1')],
  ['taken out of what was watched', () => api.forgetHistory('p1', 'm1')],
])('%s: a film started right after asks the server for its place', async (_, write) => {
  queue(at(2400), ok());
  await api.state('p1');
  await write();
  expect(api.stateIfFresh('p1', 30000)).toBeNull();
  expect(api.stateKept('p1')).toBeNull();
});

test('a title left days ago and watched again just now was left just now', async () => {
  queue(ok({progress: {m1: {position: 100, duration: 6000, updatedAt: Date.now() - 3 * 86400000}}}));
  await api.state('p1');
  api.noteProgress('p1', 'm1', 300, 6000);
  expect(resumePoint(api.stateIfFresh('p1', 30000)!.progress.m1, 6000)).toBe(296);
});
