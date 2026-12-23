// A search that is no longer wanted leaves the line, and is no failure to anybody.
import {api, setBaseUrl} from '../../src/api';
import {queue, resetXhr, sent} from './fake-xhr';

const mockFailed = jest.fn();
jest.mock('../../src/telemetry', () => ({...jest.requireActual('../../src/telemetry'), httpFailed: (...a: unknown[]) => mockFailed(...a)}));

test('an ask that is dropped is taken off the line and says nothing', async () => {
  resetXhr();
  setBaseUrl('http://tv.test');
  const abort = jest.spyOn((globalThis as unknown as {XMLHttpRequest: {prototype: {abort: () => void}}}).XMLHttpRequest.prototype, 'abort');
  const said = jest.fn();
  const line = new AbortController();
  queue({status: 200, body: '{"q":"dun","results":[]}'}, {status: 200, body: '{"q":"dune","results":[]}'});
  api.searchAll('dun', {ahead: true, signal: line.signal}).then(said, said);
  line.abort();
  expect(abort).toHaveBeenCalledTimes(1);
  await expect(api.searchAll('dune', {wait: true, signal: new AbortController().signal})).resolves.toEqual({q: 'dune', results: []});
  expect(sent.map(r => r.url)).toEqual(['http://tv.test/api/search?v=2&q=dun&ahead=1', 'http://tv.test/api/search?v=2&q=dune&wait=1']);
  // (one that was dropped before it began does not begin)
  api.searchAll('du', {signal: line.signal}).then(said, said);
  await new Promise<void>(ok => setTimeout(() => ok(), 5));
  expect([sent.length, said.mock.calls.length, mockFailed.mock.calls.length]).toEqual([2, 0, 0]);
});
