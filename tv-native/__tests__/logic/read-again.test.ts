// The history, My List and the downloads are asked for by nearly every page and are nearly always what
// they were: they are carried and read once, and asked again they are the very same object (api.ts readAgain).
import {api, setActiveProfile, setBaseUrl} from '../../src/api';
import {clearProfileCaches} from '../../src/profileScope';
import {queue, resetXhr, sent} from './fake-xhr';

const body = {
  state: JSON.stringify({progress: {m1: {position: 100, duration: 6000, updatedAt: 1}}}),
  list: JSON.stringify({items: [{id: 'm1', title: 'One'}]}),
  jobs: JSON.stringify([{id: 'j1', status: 'done', mine: true}]),
};
const reads: [string, string, () => Promise<unknown>][] = [
  ['the history', body.state, () => api.state('p1')],
  ['My List', body.list, () => api.watchlist('p1')],
  ['the downloads', body.jobs, () => api.myDownloads('p1')],
];

beforeEach(() => {
  clearProfileCaches();
  resetXhr();
  setBaseUrl('http://tv.test');
  setActiveProfile('p1');
});

test.each(reads)('%s: nothing new costs no body, and is the same object', async (_, text, read) => {
  queue({status: 200, body: text, etag: '"a"'}, {status: 304}, {status: 200, body: text.replace('m1', 'm2').replace('j1', 'j2'), etag: '"b"'}, {status: 304});
  const one = await read();
  expect(one).toEqual(JSON.parse(text));
  expect(await read()).toBe(one);
  const two = await read();
  expect(two).not.toEqual(one);
  expect(await read()).toBe(two);
  expect(sent.map(s => s.headers['If-None-Match'])).toEqual([undefined, '"a"', '"a"', '"b"']);
});

test('what was read as one person is never answered to another', async () => {
  queue({status: 200, body: body.jobs, etag: '"a"'}, {status: 200, body: '[]', etag: '"b"'});
  await api.myDownloads('p1');
  setActiveProfile('p2');
  expect(await api.myDownloads('p1')).toEqual([]);
  expect(sent[1].headers['If-None-Match']).toBeUndefined();
});

test('a refusal is the answer; a line that broke is asked once more the plain way', async () => {
  queue({status: 200, body: body.state, etag: '"a"'}, {status: 403, body: '{"error":"locked"}'}, {status: 0, fail: true}, {status: 200, body: body.state, etag: '"a"'});
  await api.state('p1');
  await expect(api.state('p1')).rejects.toMatchObject({status: 403, message: 'locked'});
  expect((await api.state('p1')).progress.m1.position).toBe(100);
  expect(sent.map(s => s.headers['If-None-Match'])).toEqual([undefined, '"a"', '"a"', undefined]);
});
