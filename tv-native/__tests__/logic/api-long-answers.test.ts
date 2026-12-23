// The long answers come over from the native side whole (a blob), the short ones as text; both read the same.
import {api, setBaseUrl} from '../../src/api';

type Got = {type: string; url: string; closed: number};
const got: Got[] = [];
let body = '';
let status = 200;
class Whole {
  readyState = 0;
  status = 0;
  statusText = '';
  responseType = '';
  onload: null | (() => void) = null;
  onerror: null | (() => void) = null;
  onabort: null | (() => void) = null;
  private url = '';
  private at: Got = {type: '', url: '', closed: 0};
  open(_m: string, url: string) {
    this.url = url;
  }
  setRequestHeader() {}
  getAllResponseHeaders() {
    return 'Content-Type: application/json\r\nETag: "e1"\r\n';
  }
  abort() {}
  get response() {
    if (this.responseType !== 'blob') return body;
    const b = new Blob([body]) as Blob & {close: () => void};
    b.close = () => {
      this.at.closed++;
    };
    return b;
  }
  send() {
    this.at = {type: this.responseType, url: this.url, closed: 0};
    got.push(this.at);
    setTimeout(() => {
      this.status = status;
      this.onload?.();
    }, 0);
  }
}
(globalThis as unknown as {XMLHttpRequest: unknown}).XMLHttpRequest = Whole;

beforeEach(() => {
  got.length = 0;
  status = 200;
  setBaseUrl('http://tv.test');
});

test('a watch history, My List, Home, the library and a search are read whole, and let go of', async () => {
  body = JSON.stringify({items: [{id: 'a', title: '\u05e9\u05dc\u05d5\u05dd \u{1f3ac}'}]});
  const asked = [api.state('p1'), api.watchlist('p1'), api.watchHistory('p1'), api.searchAll('dune')];
  for (const p of asked) expect(await p).toEqual(JSON.parse(body));
  body = '{"hero":[],"rows":[]}';
  expect(await api.home('p1')).toEqual({hero: [], rows: []});
  body = '{"movies":[{"id":"m"}],"shows":[]}';
  expect((await api.shelf('movie', true))[0].id).toBe('m');
  await new Promise<void>(r => setTimeout(r, 5));
  expect(got.map(g => [g.type, g.closed])).toEqual(got.map(() => ['blob', 1]));
  expect(got.length).toBe(6);
});

test('"nothing changed" about a long one hands back what was read, and lets go of the empty answer', async () => {
  body = '{"hero":[],"rows":[{"id":"r"}]}';
  const was = await api.home('p304');
  status = 304;
  body = '';
  expect(await api.home('p304')).toBe(was);
  await new Promise<void>(r => setTimeout(r, 5));
  expect(got.map(g => [g.type, g.closed])).toEqual([['blob', 1], ['blob', 1]]);
});

test('the short ones come as text', async () => {
  body = '{"liked":[],"disliked":[]}';
  await api.taste('p1');
  expect(got.map(g => g.type)).toEqual(['text']);
});

test("a refusal of a long one still has the server's words", async () => {
  status = 403;
  body = '{"error":"locked by admin"}';
  await expect(api.state('p1')).rejects.toMatchObject({status: 403, message: 'locked by admin'});
});
