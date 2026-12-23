// Nobody answered: what api.ts writes down about it, what it holds, and what a screen is told.
import {__resetHeldMarks, api, ApiError, heldMarkCount, setBaseUrl} from '../../src/api';
import * as tel from '../../src/telemetry';
import {recentRequests, trailTake} from '../../src/trail';
import {queue, resetXhr, sent} from './fake-xhr';

const marksWent = async () => {
  for (let i = 0; i < 20 && heldMarkCount(); i++) await new Promise<void>(r => setTimeout(r, 5));
};

beforeEach(() => {
  resetXhr();
  __resetHeldMarks();
  setBaseUrl('http://tv.test');
  tel.clear();
});

test('a request that never arrived is in the report trail and in App health, as a refused one is', async () => {
  queue({status: 0, fail: true}, {status: 500, body: '{"error":"oh"}'});
  await expect(api.taste('p1')).rejects.toMatchObject({status: 0, message: 'Cannot reach server'});
  await expect(api.watchHistory('p1')).rejects.toMatchObject({status: 500});
  expect(trailTake().filter(e => e.k === 'req').map(e => [e.m, e.p, e.s])).toEqual([
    ['GET', '/api/profiles/p1/taste', 0],
    ['GET', '/api/profiles/p1/watch-history', 500],
  ]);
  expect(recentRequests().map(r => r.s)).toEqual([0, 500]);
  const told = (tel.take()?.e || []).map(e => JSON.stringify(e));
  expect(told.filter(e => e.includes('taste')).length).toBe(1);
  expect(told.filter(e => e.includes('watch-history')).length).toBe(1);
});

// ---- a server that is starting again behind its proxy: 502 without a word of Aurora's
test('the proxy saying that nobody is there is no answer, and never printed as "502 /api/…"', async () => {
  queue({status: 502, body: ''}, {status: 504, body: '<html>Gateway timeout</html>'});
  for (let i = 0; i < 2; i++) {
    const e = (await api.taste('p1').catch((x: unknown) => x)) as ApiError;
    expect([e.status, e.message]).toEqual([0, 'Cannot reach server']);
  }
  // (App health still says which it was)
  expect(JSON.stringify(tel.take())).toContain('502');
});

test("a 502 in Aurora's own words is a refusal, as before", async () => {
  queue({status: 502, body: '{"error":"Couldn\'t load that franchise right now"}'});
  await expect(api.taste('p1')).rejects.toMatchObject({status: 502, message: "Couldn't load that franchise right now"});
});

test('a play mark sent while the server starts again is held, and stays held until it is there', async () => {
  queue({status: 502, body: ''});
  await expect(api.playMark('m1', {name: 'stall'})).rejects.toBeInstanceOf(ApiError);
  expect(heldMarkCount()).toBe(1);
  // one answer got through, and then it was away again
  queue({status: 200, body: '[]'}, {status: 502, body: ''});
  await api.profiles();
  await new Promise<void>(r => setTimeout(r, 30));
  expect(heldMarkCount()).toBe(1);
  queue({status: 200, body: '[]'}, {status: 200, body: '{"ok":true}'});
  await api.profiles();
  await marksWent();
  expect(heldMarkCount()).toBe(0);
});

test('"nothing changed" is an answer too: what was held goes', async () => {
  queue({status: 200, body: '{"hero":[],"rows":[]}', etag: '"h1"'});
  await api.home('pm');
  queue({status: 0, fail: true});
  await api.playMark('m1', {name: 'stall'}).catch(() => {});
  expect(heldMarkCount()).toBe(1);
  queue({status: 304}, {status: 200, body: '{"ok":true}'});
  await api.home('pm');
  await marksWent();
  expect(heldMarkCount()).toBe(0);
  expect(sent[sent.length - 1].url).toBe('http://tv.test/api/play-mark/m1');
});
