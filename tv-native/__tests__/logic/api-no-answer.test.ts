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
