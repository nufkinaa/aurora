// The remote's rules: which TV it shows, what it says of it, what may be played there, and what a swipe is.
import * as R from '../../src/phone/remote/remoteRules';
import type {Device} from '../../src/phone/remote/controller';
import type {NowState} from '../../src/remote/protocol';

const now = (o: Partial<NowState> = {}): NowState => ({
  id: 'e1', title: 'Episode 1', showTitle: 'Test Show', epTitle: 'Episode 1', season: 1, episode: 1, poster: null, backdrop: null,
  duration: 2700, position: 754, paused: false, buffering: false, canSeek: true, hasNext: true, nextLabel: 'S1 E2',
  subs: [], sub: null, audios: [], audio: null, subDelay: 0, ...o,
});
const tv = (id: string, o: Partial<Device> = {}): Device => ({deviceId: id, name: `TV ${id}`, kind: 'tv', mine: true, caps: {navigate: true, volume: true}, state: {screen: 'home', appState: 'active', now: null, volume: null}, ...o});

const playing = (id: string, o: Partial<NowState> = {}) => tv(id, {state: {screen: 'player', appState: 'active', now: now(o), volume: null}});
const away = (id: string) => tv(id, {state: {screen: 'home', appState: 'background', now: null, volume: null}});

test('the TV shown: the one asked for, else the one that plays, the last one used, the first', () => {
  const a = tv('a');
  const b = playing('b');
  const c = tv('c');
  expect(R.autoPick([a, b, c], 'c', 'a')).toBe('c');
  expect(R.autoPick([a, b, c], null, 'c')).toBe('b');
  expect(R.autoPick([a, c], null, 'c')).toBe('c');
  expect(R.autoPick([a, c], null, 'gone')).toBe('a');
  expect(R.autoPick([a], 'x', null)).toBe('a');
  expect(R.autoPick([a], 'x', null, true)).toBe('x');
  expect(R.autoPick([], 'x', null)).toBe('x');
  expect(R.autoPick([], null, null)).toBe(null);
});

test('what is in the way is said once, and nothing when nothing is', () => {
  const a = tv('a');
  expect(R.newsOf(false, 'a', a, true)).toBe('Reconnecting');
  expect(R.newsOf(true, 'a', away('a'), true)).toBe('Aurora is not in front on TV a. Open it there.');
  expect(R.newsOf(true, 'x', null, true)).toBe("That one isn't on any more. Choose another above.");
  expect(R.newsOf(true, 'x', null, false)).toBe('');
  expect(R.newsOf(true, 'a', a, true)).toBe('');
});

test('a TV in a few words, and whose it is when it is someone else’s', () => {
  expect(R.deviceLine(playing('a'))).toBe('Playing · Test Show · S1 E1');
  expect(R.deviceLine(playing('a', {paused: true, showTitle: null, title: 'Arrival'}))).toBe('Paused · Arrival');
  expect(R.deviceLine(tv('a'))).toBe('On Home');
  expect(R.deviceLine(away('a'))).toBe('Aurora is in the background');
  expect(R.deviceLine(tv('a', {wall: true}))).toMatch(/Who.s watching/);
  expect(R.pickerSub(tv('h', {mine: false, profile: {id: 'p2', name: 'Dana'}}))).toBe('Dana · On Home');
  expect(R.pickerSub(tv('a'))).toBe('On Home');
});

test('the episode under the show’s name; a film says nothing twice', () => {
  expect(R.subOf(now())).toBe('S1 E1 · Episode 1');
  expect(R.subOf(now({season: null, episode: null, showTitle: null, epTitle: null, title: 'Arrival'}))).toBe('');
});

test('nothing on, and nothing playing: what to do', () => {
  expect(R.howToGetOne('Maya', false)).toBe('Open Aurora on your TV, signed in as Maya, and it shows up here.');
  expect(R.howToGetOne('', true)).toMatch(/signed in as you, .* So do the other TVs of the house\.$/);
  expect(R.idleHint(tv('a'))).toBe('Pick something and it plays on TV a.');
  expect(R.idleHint(tv('a', {wall: true}))).toBe('TV a asks who is watching. Pick something and it opens as you.');
});

test('what they were watching: eight at most, nothing that is not on the server, from where it was', () => {
  const items = Array.from({length: 14}, (_, i) => ({id: `i${i}`, title: `T${i}`}));
  const got = R.idleItems([{id: 'top', title: 'Top', items: []}, {id: 'continue', title: 'x', items: [{id: 'torrent|abc', title: 'X'}, ...items]}] as never);
  expect(got).toHaveLength(8);
  expect(got[0].id).toBe('i0');
  expect(R.idleItems(null)).toEqual([]);
  expect(R.goingAt({id: 'a', title: 'A', progress: {position: 90, duration: 600}})).toBe(90);
  expect(R.goingAt({id: 'a', title: 'A', progress: {position: 590, duration: 600, finished: true}})).toBe(0);
});

test('a swipe is an arrow after a little way, and another each long step', () => {
  expect(R.swipeDir(10, 5, false)).toBe(null);
  expect(R.swipeDir(35, 4, false)).toBe('right');
  expect(R.swipeDir(-3, -40, false)).toBe('up');
  expect(R.swipeDir(60, 0, true)).toBe(null);
  expect(R.swipeDir(-71, 10, true)).toBe('left');
});

test('the line, the subtitles’ timing, the volume', () => {
  expect(R.secondAt(150, 300, 2700)).toBe(1350);
  expect(R.secondAt(-20, 300, 2700)).toBe(0);
  expect(R.secondAt(400, 300, 2700)).toBe(2700);
  expect(R.secondAt(10, 0, 2700)).toBe(0);
  expect(R.skipTo(20, -30, 100)).toBe(0);
  expect(R.skipTo(90, 30, 100)).toBe(100);
  expect(R.skipTo(90, 30, 0)).toBe(120);
  expect([0, 0.5, -1].map(R.delayText)).toEqual(['In time', '+0.5 s', '−1.0 s']);
  expect(R.nudged(0.2, 0.5)).toBe(0.7);
  expect(R.nudged(0.1, -0.5)).toBe(-0.4);
  const volume = {supported: true, level: 0.5, muted: false, scope: 'system'} as const;
  const loud = (o: Partial<Device> = {}) => tv('a', {state: {screen: 'home', appState: 'active', now: null, volume}, ...o});
  expect(R.volumeOk(loud())).toBe(true);
  expect(R.volumeOk(loud({caps: {navigate: true, volume: false}}))).toBe(false);
  expect(R.volumeOk(tv('a'))).toBe(false);
});
