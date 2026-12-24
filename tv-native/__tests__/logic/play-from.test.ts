// Play on a search's best match (src/playFrom.ts): how much is still to be asked once it is pressed, and
// where a show goes on.
import {api, HeroItem, setActiveProfile, setBaseUrl} from '../../src/api';
import {playFrom, warmPlay} from '../../src/playFrom';

jest.mock('../../src/navLock', () => ({canNavigate: () => true}));

const show = {id: 's1', type: 'show', title: 'Dark', seasons: [{number: 1, episodes: [1, 2, 3].map(n => ({id: `e${n}`, season: 1, episode: n, title: `Name ${n}`}))}]};
const answers: Record<string, unknown> = {};
let asked: string[] = [];
class FakeXHR {
  status = 0;
  readyState = 0;
  response = '';
  onload: null | (() => void) = null;
  onerror: null | (() => void) = null;
  url = '';
  open(_: string, url: string) {
    this.url = url.replace('http://tv.test', '').replace(/\?.*/, '');
  }
  setRequestHeader() {}
  getAllResponseHeaders() {
    return 'Content-Type: application/json\r\n';
  }
  abort() {}
  send() {
    asked.push(this.url);
    setTimeout(() => {
      const a = answers[this.url];
      if (a === 'lost') return this.onerror?.();
      this.status = a ? 200 : 404;
      this.response = JSON.stringify(a || {error: 'no'});
      this.readyState = 4;
      this.onload?.();
    }, 5);
  }
}
(globalThis as unknown as {XMLHttpRequest: unknown}).XMLHttpRequest = FakeXHR;

const lead = {id: 's1', type: 'show', title: 'Dark', inLibrary: 's1', imdbId: 'tt5753856'} as unknown as HeroItem;
const nav = {push: jest.fn(), isFocused: () => true};
const rest = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const STATE = '/api/profiles/me/state';
beforeEach(() => {
  setBaseUrl('http://tv.test');
  api.forgetState();
  setActiveProfile('me');
  asked = [];
  nav.push.mockClear();
  Object.assign(answers, {
    '/api/item/s1': show,
    '/api/item/e3': {id: 'e3', type: 'episode', title: 'Three', videoUrl: '/stream/file/e3'},
    '/api/tv/start/e3': {v: 1, reads: null},
    '/api/tv/tuning': {},
    [STATE]: {progress: {e1: {position: 3000, duration: 3000, finished: true}, e2: {position: 3000, duration: 3000, finished: true}}},
  });
});

test('the focus has rested on Play: the press asks nothing any more, and neither does the player', async () => {
  await warmPlay('me', lead);
  await rest(40);
  asked = [];
  await playFrom(nav as never, 'me', lead);
  expect(nav.push).toHaveBeenCalledWith('Player', {id: 'e3', title: 'Dark · S1 E3'});
  await Promise.all([api.itemToPlay('e3', 'me'), api.start('e3', 0, false)]);
  expect(api.stateIfFresh('me', 30000)).toBeTruthy();
  expect(asked).toEqual([]);
});

test('a history that cannot be read: the page of the show, and never its first episode', async () => {
  await api.item('s1', 'me'); // (the page knows the show; then the Wi-Fi goes for a moment)
  answers[STATE] = 'lost';
  await playFrom(nav as never, 'me', lead);
  expect(nav.push).toHaveBeenCalledWith('Detail', {item: lead, save: true});
});
