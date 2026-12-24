// The TV's player, driven the way the remote drives it: what is on the picture, where the focus is, what
// each key does, the panels, the skip button and the end.
import {act} from 'react-test-renderer';
import {back, close, drawn, episode, film, key, last, mockBack, mockFocus, mockPlayed, mockSent, mockServer, mockVideo, nav, next, open, press, report, said, start, told, wait} from './player-rig';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {ApiError} from '../../src/api';
import {openReport, overlayOpen} from '../../src/overlay';
import {cueBeside, cueRoom} from '../../src/playback/face/Face';
import {holdDistance, holdLasts, holdVmax} from '../../src/playback/scrubAccel';
import {activePlayer} from '../../src/remote/player';
import * as telemetry from '../../src/telemetry';

describe('while it plays', () => {
  test('before the picture its name; after it nothing, and one thing holds the focus', async () => {
    await open(film);
    expect(said()).toContain('Dune');
    await start();
    expect(said().replace('Hello there', '').trim()).toBe('');
    expect(mockFocus.on?.id).toBe('rest');
  });

  test('OK pauses and shows the bar; the line has the focus; OK plays on and the bar goes by itself', async () => {
    await open(film);
    await start();
    await key('select');
    expect(mockVideo.props.paused).toBe(true);
    expect(mockFocus.on?.id).toBe('Dune, paused');
    expect(said()).toContain('Who is this?');
    await wait(9000);
    expect(said()).toContain('Settings'); // (never away from a standing picture)
    await key('select');
    expect(mockVideo.props.paused).toBe(false);
    await wait(5000);
    expect(said()).not.toContain('Settings');
    expect(mockFocus.on?.id).toBe('rest');
  });

  test('a film that stands lets the TV fall asleep, one that plays does not', async () => {
    const awake = () => mockVideo.props.preventsDisplaySleepDuringVideoPlayback;
    await open(film);
    await start();
    expect(awake()).toBe(true);
    await key('select');
    expect(awake()).toBe(false);
    await key('select');
    expect(awake()).toBe(true);
  });

  // (the library hears a change of this at once: its patch, test/tv-patches.test.js)
  test('watching together, begun over a film that stands, keeps the TV awake; when it is over the TV may sleep', async () => {
    const awake = () => mockVideo.props.preventsDisplaySleepDuringVideoPlayback;
    await open(film);
    await start(300);
    await key('select');
    expect(awake()).toBe(false);
    await key('menu');
    await press('Watch together');
    await press('Start with a code');
    await told('party_created', {party: {code: 'ABCD', item: {id: 'f1'}, host: {id: 'h', name: 'Dana'}, you: 'h', members: [{id: 'h', name: 'Dana'}], now: Date.now(), state: {at: Date.now(), playing: false, position: 300}}});
    expect(mockVideo.props.paused).toBe(true);
    expect(awake()).toBe(true);
    await told('party_ended', {code: 'ABCD'});
    expect(mockVideo.props.paused).toBe(true);
    expect(awake()).toBe(false);
  });

  test('an arrow steps ten seconds and one seek is made; Back takes the marker back', async () => {
    await open(film);
    await start();
    await key('right');
    await key('right');
    await wait(1000);
    expect(mockVideo.seeks.length).toBeGreaterThan(0);
    expect(mockVideo.seeks.pop()).toBeCloseTo(24, 0);
    await report(24);
    await wait(5000);
    mockVideo.seeks.length = 0;
    await key('left');
    await back();
    await wait(1000);
    expect(mockVideo.seeks.pop() ?? 24).toBeCloseTo(24, 0);
  });

  test('holding an arrow glides, one seek is made, and the way back is offered', async () => {
    await open(film);
    await start(1000);
    await key('longRight', 0);
    await wait(3000);
    expect(mockVideo.seeks).toEqual([]);
    await key('longRight', 1);
    await wait(1500);
    expect(mockVideo.seeks.length).toBe(1);
    expect(mockVideo.seeks[0]).toBeGreaterThan(1064);
    expect(said()).toContain('Back to 16:44');
    await press('Back to 16:44');
    await wait(600);
    expect(mockVideo.seeks.pop()).toBeCloseTo(1004, 0);
  });

  test('a held arrow: the sun goes by itself, and is always where the time says; let go, it stands there', async () => {
    type Way = {toValue: number; duration: number; easing: (u: number) => number};
    const {Animated} = jest.requireMock('react-native');
    const real = Animated.timing;
    const vmax = holdVmax(6000);
    const long = holdLasts({dir: 1, at: 0, from: 0, vmax}, 6000); // (as long as the hold can last: the whole film)
    const glides: {x: {v: number}; way: Way}[] = [];
    Animated.timing = (x: {v: number}, way: Way) => {
      if (way.duration === long) glides.push({x, way});
      return real(x, way);
    };
    try {
      await open(film);
      await start(1000);
      await key('longRight', 0);
      expect(glides.length).toBe(1);
      const {x, way} = glides[0];
      const first = x.v; // 16:44 and the hold's first ten seconds
      const second = (at: number) => (at / first) * 1014;
      for (const ms of [0, 500, 2500, 9000, 20_000]) {
        expect(second(first + way.easing(ms / long) * (way.toValue - first))).toBeCloseTo(1014 + holdDistance(ms / 1000, vmax), 1);
      }
      await wait(3000);
      expect(x.v).toBe(first); // (nothing here moved it meanwhile)
      await key('longRight', 1);
      const [m, sec] = said().match(/(\d+):(\d\d)/)!.slice(1).map(Number);
      expect(Math.abs(second(x.v) - (m * 60 + sec))).toBeLessThan(1.5);
    } finally {
      Animated.timing = real;
    }
  });

  test('an arrow told as it goes down: UP opens the sound at once and once, LEFT and RIGHT wait for the release', async () => {
    await open(film);
    await start();
    await key('right', 0);
    await wait(800);
    expect(mockVideo.seeks).toEqual([]);
    await key('right', 1);
    await wait(800);
    expect(mockVideo.seeks).toHaveLength(1);
    await back();
    await wait(1500);
    await key('up', 0);
    expect(said()).toContain('Subtitles and sound');
    await key('up', 1);
    expect(said().split('Subtitles and sound')).toHaveLength(2);
  });

  test('a remote with keys for play and pause; the menu key is the gear', async () => {
    await open(film);
    await start();
    await key('play');
    expect(mockVideo.props.paused).toBe(false);
    await key('pause');
    expect(mockVideo.props.paused).toBe(true);
    await key('playPause');
    expect(mockVideo.props.paused).toBe(false);
  });

  test('the bar: UP from the line opens the sound, and closing it gives the line the focus back', async () => {
    await open(film);
    await start();
    await key('right');
    await wait(800);
    expect(mockFocus.on?.id).toBe('Dune, playing');
    await key('up');
    expect(said()).toContain('Not in time?');
    await back();
    expect(said()).not.toContain('Not in time?');
    expect(mockFocus.on?.id).toBe('Dune, playing');
  });

  test('nothing is saved before the film has moved, then its place every few seconds', async () => {
    mockServer.state = {progress: {f1: {position: 900, duration: 6000}}};
    await open(film);
    await wait(12000);
    expect(last('saveProgress')).toBeUndefined();
    await start(896);
    await report(907);
    await wait(6000);
    expect(last('saveProgress')?.slice(0, 4)).toEqual(['me', 'f1', expect.closeTo(907, 0), 6000]);
  });

  test('Back hides the bar, then leaves', async () => {
    await open(film);
    await start();
    await key('right');
    await wait(1000);
    await back();
    expect(said()).not.toContain('Settings');
    expect(mockBack[mockBack.length - 1]()).toBe(false);
  });

  test('a saved place: it goes there, says so, and offers the beginning', async () => {
    mockServer.state = {progress: {f1: {position: 900, duration: 6000}}};
    await open(film);
    await start(896);
    expect(mockVideo.seeks[0]).toBeCloseTo(896, 0);
    expect(said()).toContain('From 14:56');
    mockVideo.seeks.length = 0;
    await press('Start over');
    await wait(600);
    expect(mockVideo.seeks).toEqual([0]);
  });
});

describe('the panels', () => {
  test('UP: any subtitles in three presses, a tick on the one that is on, and Back', async () => {
    await open(film);
    await start();
    await key('up');
    expect(said()).toContain('Subtitles and sound');
    expect(mockFocus.on?.id).toContain('English');
    await press('Hebrew');
    await wait(500);
    expect(said()).toContain('שלום');
    await press('Not in time?');
    expect(said()).toContain('As it came');
    await press('Later');
    expect(said()).toContain('0.5 s later');
    await back(); // to the first page
    expect(said()).toContain('Subtitles and sound');
    await back();
    expect(said()).not.toContain('Subtitles and sound');
    expect(mockFocus.on?.id).toBe('rest');
  });

  test('the gear: speed, picture, stopping by itself, and what is wrong', async () => {
    mockServer.features = {};
    await open(film);
    await start();
    await key('menu');
    for (const w of ['Speed', 'Picture', 'Less data', 'Stop by itself', 'Watch together']) expect(said()).toContain(w);
    await press('1.5');
    expect(mockVideo.props.rate).toBe(1.5);
    await press('30 min');
    expect(said()).toContain('Stops in 30 min');
    await press('Something wrong with this one?');
    expect(said()).toContain('What is wrong?');
    expect(said()).not.toContain('Skip intro is at the wrong place');
    await back();
    expect(mockFocus.on?.id).toContain('Something wrong');
    await press('Watch together');
    expect(said()).toContain('Everyone sees the same moment');
    await back();
    await back();
    await wait(31 * 60000);
    expect(nav.goBack).toHaveBeenCalled();
  });

  test("beside a panel nothing is drawn for the clock of the bar it covers; closed, the bar is at the film's place", async () => {
    await open(film);
    await start();
    await key('down');
    await press('Settings');
    const {props} = mockVideo;
    for (let t = 5; t <= 15; t++) await report(t);
    expect(mockVideo.props).toBe(props);
    await back();
    expect(said()).toContain('−1:39:45');
    // (a timer's minutes stand in the panel)
    await press('Settings');
    await press('30 min');
    jest.setSystemTime(Date.now() + 61000);
    await report(16);
    expect(said()).toContain('Stops in 29 min');
  });

  test('the words of the film are not drawn again with every second of the bar, only in another look', async () => {
    await open(film);
    await start();
    await key('up');
    await press('Hebrew');
    await wait(500);
    await back();
    await key('down');
    const cue = () => drawn().findAll(n => (n.type as unknown) === 'Text' && n.children.join('').includes('שלום'))[0].props;
    const was = cue();
    await report(5);
    await report(6);
    expect(cue()).toBe(was);
    await act(async () => void activePlayer()!.pause());
    expect(cue()).toBe(was);
  });

  test.each([['a film', film], ['a show', episode]])('DOWN on the picture brings the time line and opens no list: %s', async (_, what) => {
    mockServer.nextEpisode = next;
    await open(what);
    await start();
    await key('down');
    await wait(100);
    expect(mockFocus.on?.id).toContain('playing');
    expect(said()).not.toContain('You are watching this one');
  });

  test('Episodes: those of a show, open at this one; another one is played', async () => {
    mockServer.nextEpisode = next;
    await open(episode);
    await start();
    await key('down');
    await press('Episodes');
    await wait(100);
    expect(said()).toContain('You are watching this one');
    expect(mockFocus.on?.id).toContain('Name 4');
    await press('Name 3');
    expect(nav.replace).toHaveBeenCalledWith('Player', expect.objectContaining({id: 'e3'}));
  });

  test('the episodes of a short season: all of them are there, once each, whatever files there are', async () => {
    const files = [1, 2, 3, 3, 4, 5, 6].map((n, i) => ({id: n === 4 ? 'e4' : `f${i}`, season: 1, episode: n, title: `Name ${n}`}));
    await open(episode, {}, (id: string) => (id === 's1' ? {id, type: 'show', title: 'Dark', seasons: [{number: 1, episodes: files}]} : {...episode, id}));
    await start();
    await key('down');
    await press('Episodes');
    await wait(100);
    expect(said().match(/Name \d/g)).toEqual([1, 2, 3, 4, 5, 6].map(n => `Name ${n}`));
    expect(drawn().findAll(n => n.props.getItemLayout)[0].props.initialScrollIndex).toBe(0); // (else the first ones are never drawn)
  });

  test('Who is this?: beside the standing picture, the subtitles make room, Back returns to the bar', async () => {
    mockServer.xray = {cast: [{name: 'Zendaya', role: 'Chani'}]};
    await open(film);
    await start();
    await key('select');
    await press('Who is this?');
    await wait(200);
    expect(said()).toContain('Zendaya');
    expect(cueBeside({s: {panel: 'who'}} as never, 32).right).toBeGreaterThan(400);
    expect(mockVideo.props.paused).toBe(true);
    await back();
    expect(said()).not.toContain('Zendaya');
    expect(said()).toContain('Settings');
    expect(mockVideo.props.paused).toBe(true);
  });
});

describe('the intro', () => {
  test('one button that holds the focus while it is there; the second episode asks about always', async () => {
    mockServer.introAuto = {intro: {start: 20, end: 80}};
    await open(episode);
    await start(10);
    expect(said()).not.toContain('Skip intro');
    await report(21);
    expect(said()).toContain('Skip intro');
    expect(mockFocus.on?.id).toContain('Skip intro');
    await key('select');
    await wait(600);
    expect(mockVideo.seeks.pop()).toBe(80);
    await report(81);
    expect(said()).not.toContain('Skip intro');
    expect(mockVideo.props.paused).toBe(false);
    await wait(200);
    expect(mockFocus.on?.id).toBe('rest');
    await close();
    await open({...episode, id: 'e5', episode: 5});
    await start(20);
    await key('select');
    await wait(200);
    expect(said()).toContain('Always skip for this show?');
    await press('Always');
    expect(said()).toContain('From now on it skips by itself');
    await close();
    mockVideo.seeks.length = 0;
    await open({...episode, id: 'e6', episode: 6});
    await start(20);
    await wait(200);
    expect(mockVideo.seeks.pop()).toBe(80);
    expect(said()).toContain('Skipped the intro');
    await press('Watch it');
    await wait(600);
    expect(mockVideo.seeks.pop()).toBe(20);
    await report(21);
    expect(mockVideo.seeks).toEqual([]); // (once is enough: it is not taken away again)
  });

  // (it leaves the focus with someone on the bar's buttons, and the app said it had moved it: the next UP
  // was taken for one that moved nothing, and opened the subtitles)
  test('it comes while someone is on the bar: UP from the buttons goes to the time line, and no more', async () => {
    mockServer.introAuto = {intro: {start: 20, end: 80}};
    const go = (id: string) => act(async () => drawn().findAll(n => n.props.uiId === id && n.props.node)[0].props.node.requestTVFocus());
    await open({...episode, id: 'f1', showId: 's2', showTitle: 'Fargo'}); // (nobody said "always" of this one)
    await start(10);
    await key('select');
    await key('select');
    await go('player.settings.open');
    await key('down', 1);
    await report(21);
    expect(said()).toContain('Skip intro');
    expect(mockFocus.on?.id).toContain('Settings');
    await go('player.scrub');
    await key('up', 1);
    expect(mockFocus.on?.id).toContain('playing');
  });
});

test('an intro said to be wrong is not offered again in that episode; one an older Aurora put away stays away for the show', async () => {
  mockServer.introAuto = {intro: {start: 20, end: 80}};
  mockServer.report = {};
  const one = {...episode, showId: 's2'}; // (not the show whose intro was said to go by itself, above)
  await open(one);
  await start(20);
  expect(said()).toContain('Skip intro');
  await key('menu');
  await press('Something wrong with this one?');
  await press('Skip intro is at the wrong place');
  expect(last('report')?.[0]).toBe('Skip intro is at the wrong place: Dark S1E4 (0:20 to 1:20)');
  await report(26);
  expect(said()).not.toContain('Skip intro');
  await close();
  await open(one);
  await start(20);
  expect(said()).not.toContain('Skip intro');
  await close();
  await open({...one, id: 'e5', episode: 5});
  await start(20);
  expect(said()).toContain('Skip intro');
  await close();
  await AsyncStorage.setItem('aurora.introIgnore', JSON.stringify(['show:s2']));
  await open({...one, id: 'e6', episode: 6});
  await start(20);
  expect(said()).not.toContain('Skip intro');
  await AsyncStorage.removeItem('aurora.introIgnore');
});

describe('the end', () => {
  test('somebody goes back into a film that had ended: it plays, and its last page is gone', async () => {
    mockServer.franchiseNext = {next: {kicker: 'Next', position: 2, total: 3, entry: {title: 'Dune: Part Two', type: 'movie', onServer: {id: 'f2', type: 'movie'}}}};
    await open(film);
    await start(5890);
    await act(async () => mockVideo.props.onEnd());
    await wait(300);
    expect(said()).toContain('2 of 3 in the series');
    await act(async () => activePlayer()!.seekTo(1200));
    await wait(1000);
    expect(mockVideo.seeks.pop()).toBe(1200);
    await report(1201);
    expect(said()).not.toContain('in the series');
    await wait(20000);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  test('an episode: the next one is offered at the credits, counts, and starts by itself', async () => {
    mockServer.nextEpisode = next;
    mockServer.introAuto = {credits: {start: 2900}};
    await open(episode);
    await start(2890);
    expect(said()).not.toContain('Next episode');
    await report(2901);
    expect(said()).toContain('Next episode');
    expect(said()).toContain('S1 E5 · Five');
    await key('select'); // (a press meant for the film a moment earlier answers nothing)
    expect(nav.replace).not.toHaveBeenCalled();
    await wait(8500);
    expect(nav.replace).toHaveBeenCalledWith('Player', expect.objectContaining({id: 'e5', lastTouch: expect.any(Number)}));
  });

  test('nobody has touched the remote for hours: it asks first', async () => {
    mockServer.nextEpisode = next;
    mockServer.introAuto = {credits: {start: 2900}};
    await open(episode, {lastTouch: Date.now() - 3 * 3600000});
    await start(2896);
    await wait(100);
    expect(said()).toContain('Still watching?');
    await wait(20000);
    expect(nav.replace).not.toHaveBeenCalled();
    await press('Stop here');
    expect(nav.goBack).toHaveBeenCalled();
  });

  test('a film: how it was, in one press; then like it, or the end', async () => {
    mockServer.similar = {items: ['A', 'B', 'C', 'D'].map(t => ({id: t, imdbId: `tt${t}`, title: `Film ${t}`, type: 'movie'}))};
    mockServer.mayAskHow = {ask: true};
    await open(film);
    await start(5890);
    await report(5940);
    await wait(100);
    expect(said()).toContain('How was it?');
    await press('It was good');
    expect(last('sayHow')).toEqual(['me', 'f1', 'good']);
    expect(said()).not.toContain('How was it?');
    await act(async () => mockVideo.props.onEnd());
    await wait(300);
    expect(said()).toContain('More like it');
    expect(said()).toContain('Film C');
    expect(said()).not.toContain('Film D');
    expect(mockFocus.on?.id).toBe('Film A');
  });

  test('a film of a series: the next one, counting on the last screen', async () => {
    mockServer.franchiseNext = {next: {kicker: 'Next', position: 2, total: 3, entry: {title: 'Dune: Part Two', type: 'movie', onServer: {id: 'f2', type: 'movie'}}}};
    await open(film);
    await start(5890);
    await report(5940);
    await wait(100);
    expect(said()).toContain('Next in the series, 2 of 3');
    await press('Watch the credits');
    await act(async () => mockVideo.props.onEnd());
    await wait(300);
    expect(said()).toContain('2 of 3 in the series');
    await wait(16000);
    expect(nav.replace).toHaveBeenCalledWith('Player', expect.objectContaining({id: 'f2'}));
  });

  test('somebody is told once, however often they are pressed before the server has answered', async () => {
    mockServer.mayAskHow = {ask: true};
    mockServer.recommendPeople = {people: [{id: 'd', name: 'Dana', state: 'ok'}]};
    let answer: (r: object) => void = () => {};
    let sends = 0;
    mockServer.recommend = () => {
      sends++;
      return new Promise(ok => (answer = ok));
    };
    await open(film);
    await start(5890);
    await report(5940);
    await wait(100);
    await press('Loved it');
    const ok = async () => {
      await wait(900); // (deaf until then)
      await act(async () => drawn().findAll(n => (n.type as unknown) === 'Focusable' && n.props.accessibilityLabel === 'Tell Dana')[0].props.onPress());
      await wait(100);
    };
    await ok();
    await ok();
    expect(sends).toBe(1);
    await act(async () => answer({sent: [], refused: [{line: "That's plenty for now"}]}));
    await wait(100);
    expect(said()).toContain("That's plenty for now");
    await ok(); // (refused, it may be tried again)
    expect(sends).toBe(2);
    await act(async () => answer({sent: [{to: 'd'}]}));
    await wait(100);
    expect(said()).toContain('Sent');
    await ok();
    expect(sends).toBe(2);
  });
});

describe('watching together', () => {
  const others = (state: object) => ({
    code: 'ABCD',
    item: {id: 'e4'},
    host: {id: 'h', name: 'Dana'},
    you: 'me',
    members: [
      {id: 'h', name: 'Dana'},
      {id: 'me', name: 'Me'},
    ],
    now: Date.now(),
    state: {at: Date.now(), ...state},
  });

  test('lands where the others are, stops with them, and says what was done here', async () => {
    mockServer.nextEpisode = next;
    await open(episode, {party: 'ABCD'});
    expect(mockSent.some(d => d.type === 'party_join' && d.code === 'ABCD')).toBe(true);
    await told('party_joined', {party: others({playing: true, position: 500})});
    await start();
    // held on a frame a little ahead of them, going when they get there, and then left alone
    const held = mockVideo.seeks[mockVideo.seeks.length - 1];
    expect(held).toBeGreaterThan(500);
    expect(held).toBeLessThan(505);
    expect(mockVideo.props.paused).toBe(true);
    mockVideo.seeks.length = 0;
    let went = 0;
    for (let i = 0; i < 30; i++) {
      await wait(190);
      if (mockVideo.props.paused) continue;
      went = went || Date.now();
      await report(held + (Date.now() - went) / 1000);
    }
    expect(went).toBeGreaterThan(0);
    expect(mockVideo.seeks).toEqual([]);
    await told('party_state', {code: 'ABCD', playing: false, position: 520, at: Date.now(), kind: 'pause', by: 'Dana'});
    expect(mockVideo.props.paused).toBe(true);
    expect(mockVideo.props.preventsDisplaySleepDuringVideoPlayback).toBe(true); // (it goes on when they do)
    await wait(600);
    expect(mockVideo.seeks.pop()).toBe(520);
    expect(said()).toContain('Dana paused');
    await report(520);
    mockSent.length = 0;
    await wait(3000);
    await key('select');
    expect(mockSent.find(d => d.type === 'party_state')).toMatchObject({playing: true, kind: 'play'});
    // the next episode is the leader's to start
    await report(2996);
    await wait(30000);
    expect(nav.replace).not.toHaveBeenCalled();
    await close();
    expect(mockSent.pop()).toEqual({type: 'party_leave'});
  });

  test('one press asks somebody in: the first starts the watching together, the next goes along', async () => {
    const who = (id: string, name: string, state = 'ok', line = '') => ({id, name, state, line, waitMin: 0});
    mockServer.askable = {people: [who('z', 'Zoe'), who('a', 'Avi'), who('k', 'Kid', 'kids', "Not for Kid's age")]};
    mockServer.household = {items: []};
    mockServer.householdSent = {items: [{hh: {to: [{id: 'z', at: 5}]}}]};
    await open(film);
    await start(300);
    await key('menu');
    await press('Watch together');
    await press('Ask somebody in');
    expect(said()).toMatch(/You and them.*Zoe.*Everyone.*Avi.*Kid.*Not for Kid's age/s);
    mockSent.length = 0;
    await press('\u200eZoe');
    expect(mockSent.find(d => d.type === 'party_create')).toMatchObject({to: ['z']});
    await told('party_created', {party: {...others({playing: true, position: 304}), you: 'h'}});
    expect(said()).toContain('Asked');
    await press('\u200eAvi');
    expect(mockSent.find(d => d.type === 'party_ask')).toEqual({type: 'party_ask', to: ['a']});
    await back();
    expect(said()).toContain('Watching together');
    expect(said()).toContain('ABCD');
    await close();
  });

  test('a leader sends the others along, and leaves only at the second Back', async () => {
    await open(film);
    await start(300);
    await key('menu');
    await press('Watch together');
    await press('Start with a code');
    await told('party_created', {party: {...others({playing: true, position: 304}), you: 'h'}});
    expect(said()).toContain('ABCD');
    await back();
    await back();
    mockSent.length = 0;
    await key('right');
    await wait(1000);
    expect(mockSent.find(d => d.type === 'party_state' && d.kind === 'seek')).toBeTruthy();
    await back();
    await wait(300);
    await back();
    expect(said()).toContain('Press Back again to leave');
    expect(mockBack[mockBack.length - 1]()).toBe(false);
    await close();
    expect(mockSent.pop()).toEqual({type: 'party_leave', handover: true});
  });
});

describe('when it stops', () => {
  const audioOn = () => drawn().findAll(n => /, chosen$/.test(String(n.props.accessibilityLabel || ''))).map(n => n.props.accessibilityLabel).join(' ');
  const busy = () => ({ok: false, status: 503, text: async () => '', headers: {get: () => null}});
  test('"Less data", and a jump before the server had it ready: the lighter picture comes, at the new place', async () => {
    mockServer.features = {};
    await open(film);
    await start(600);
    const usual = globalThis.fetch;
    const waits: (() => void)[] = [];
    (globalThis as {fetch: unknown}).fetch = jest.fn((u: string) => new Promise(done => waits.push(() => done(usual(u)))));
    const answers = async () => {
      await act(async () => waits.splice(0).forEach(go => go()));
      await wait(100);
    };
    await key('menu');
    await press('Less data');
    await back();
    await back();
    await key('right');
    await wait(1500);
    const place = mockVideo.seeks[mockVideo.seeks.length - 1];
    expect(place).toBeGreaterThan(605);
    await answers();
    await answers();
    expect(mockVideo.props.source.uri).toMatch(/v=h264-/);
    expect(Math.abs(Number(/f1\/(\d+)\//.exec(mockVideo.props.source.uri)![1]) - place)).toBeLessThan(5);
  });

  test.each([
    ['another sound', () => activePlayer()!.setAudio('1'), /f1\/\d\/index\.m3u8\?v=h264-720&a=1/],
    ['a jump far away', () => activePlayer()!.seekTo(3000), /f1\/2998\/index\.m3u8\?v=h264-720/],
  ])('"Less data", and %s before the server had it ready: the lighter picture still comes', async (_, then, comes) => {
    await open({...film, audioTracks: [...film.audioTracks, {index: 1, language: 'fra'}], audio: {compatible: false}});
    await start();
    await act(async () => mockVideo.props.onLoad({duration: 300, naturalSize: {}, audioTracks: [{selected: true}]}));
    expect(mockVideo.props.source.uri).toContain('v=copy');
    const usual = globalThis.fetch;
    const waits: (() => void)[] = [];
    (globalThis as {fetch: unknown}).fetch = jest.fn((u: string) => new Promise(done => waits.push(() => done(usual(u)))));
    await key('menu');
    await press('Less data');
    await act(async () => void then());
    await wait(500);
    for (let i = 0; i < 2; i++) {
      await act(async () => waits.splice(0).forEach(go => go()));
      await wait(100);
    }
    expect(mockVideo.props.source.uri).toMatch(comes);
  });

  test('"Less data", then a jump far away the server says a quick no to at first: the lighter picture still comes', async () => {
    await open({...film, audio: {compatible: false}});
    await start();
    await act(async () => mockVideo.props.onLoad({duration: 300, naturalSize: {}, audioTracks: [{selected: true}]}));
    const usual = globalThis.fetch;
    const answers = [() => new Promise(() => {}), async () => ({...busy(), status: 500})];
    (globalThis as {fetch: unknown}).fetch = jest.fn((u: string) => (answers.shift() || usual)(u as never));
    await key('menu');
    await press('Less data');
    await act(async () => void activePlayer()!.seekTo(3000));
    await wait(3000);
    expect(answers).toHaveLength(0);
    expect(mockVideo.props.source.uri).toMatch(/f1\/2998\/index\.m3u8\?v=h264-720/);
  });

  // A film from the server that is asked for a place far away, whose answer waits; then `no` is what
  // the server says to every stream but the one that plays.
  const jumping = async () => {
    await open({...film, audioTracks: [...film.audioTracks, {index: 1, language: 'fra'}], audio: {compatible: false}});
    await start();
    await act(async () => mockVideo.props.onLoad({duration: 300, naturalSize: {}, audioTracks: [{selected: true}]}));
    const usual = globalThis.fetch;
    let first = true;
    (globalThis as {fetch: unknown}).fetch = jest.fn((u: string) => {
      const no = !first && /a=1|v=h264-/.test(u);
      const held = first;
      first = false;
      return held ? new Promise(() => {}) : no ? Promise.resolve({...busy(), status: 500}) : usual(u);
    });
    await act(async () => void activePlayer()!.seekTo(3000));
    await wait(600);
  };

  test.each([
    ['another sound', () => activePlayer()!.setAudio('1'), "That sound isn't ready yet"],
    ['"Less data"', () => press('Less data'), 'A lighter picture is not possible right now'],
  ])('a jump far away, and %s before it is there, which is refused: the jump still comes', async (_, then, says) => {
    await jumping();
    await key('menu');
    await act(async () => void (await then()));
    await wait(1000);
    expect(said()).toContain(says);
    expect(mockVideo.props.source.uri).toMatch(/f1\/2998\/index\.m3u8\?v=copy(?!&a=)/);
  });

  test('a jump far away while the stream of the one before still loads: a sound chosen then comes at the last place', async () => {
    await jumping();
    await act(async () => mockVideo.props.onLoad({duration: 300, naturalSize: {}, audioTracks: [{selected: true}]}));
    (globalThis as {fetch: unknown}).fetch = jest.fn(async () => ({...busy(), ok: true, status: 200}));
    await act(async () => void activePlayer()!.setAudio('1'));
    await wait(1000);
    expect(mockVideo.props.source.uri).toMatch(/f1\/2998\/index\.m3u8\?v=copy&a=1/);
  });

  test('"Best" while a jump far away is on its way: the film is opened there, not at the place it left', async () => {
    await open({...film, audio: {compatible: false}});
    await start();
    await act(async () => mockVideo.props.onLoad({duration: 300, naturalSize: {}, audioTracks: [{selected: true}]}));
    await key('menu');
    await press('Less data');
    await wait(500);
    await start(0);
    await act(async () => mockVideo.props.onLoad({duration: 300, naturalSize: {}, audioTracks: [{selected: true}]}));
    (globalThis as {fetch: unknown}).fetch = jest.fn(() => new Promise(() => {}));
    await act(async () => void activePlayer()!.seekTo(3000));
    await wait(600);
    await press('Best');
    expect(nav.replace).toHaveBeenCalledWith('Player', expect.objectContaining({remote: expect.objectContaining({position: 3000})}));
  });

  test('another sound, then "Less data" that is refused before the sound is there: the sound still comes', async () => {
    mockServer.features = {};
    await open({...film, audioTracks: ['eng', 'fre'].map((language, index) => ({index, language, original: !index}))});
    await start(600);
    const usual = globalThis.fetch;
    const refused = async () => ({...busy(), status: 500});
    (globalThis as {fetch: unknown}).fetch = jest.fn((u: string) => new Promise(done => setTimeout(() => done((/v=h264-/.test(u) ? refused : usual)(u)), 1000)));
    await act(async () => void activePlayer()!.setAudio('1'));
    await key('menu');
    await press('Less data');
    await wait(5000);
    expect(said()).toContain('A lighter picture is not possible right now');
    expect(mockVideo.props.source.uri).toMatch(/v=copy&a=1/);
  });

  test('a sound that came along with "Less data", then the one before it, refused: the tick is on the one that is heard', async () => {
    mockServer.features = {};
    await open({...film, audioTracks: ['eng', 'fre'].map((language, index) => ({index, language, original: !index}))});
    await start(600);
    const usual = globalThis.fetch;
    const no = async () => ({...busy(), status: 500});
    // (the answer about the sound alone is still on its way)
    (globalThis as {fetch: unknown}).fetch = jest.fn((u: string) => (/v=copy&a=1/.test(u) ? new Promise(() => {}) : /a=1/.test(u) ? usual(u) : no()));
    await act(async () => void activePlayer()!.setAudio('1'));
    await key('menu');
    await press('Less data');
    await wait(1000);
    expect(mockVideo.props.source.uri).toMatch(/v=h264-720&a=1/);
    await start(0);
    await back();
    await act(async () => void activePlayer()!.setAudio('0'));
    await wait(1000);
    expect(said()).toContain("That sound isn't ready yet");
    await key('up');
    expect(audioOn()).toMatch(/French/);
  });

  test('another sound, "Less data" and a step ahead, all before the server had either ready: both come', async () => {
    mockServer.features = {};
    await open({...film, audioTracks: ['eng', 'fre'].map((language, index) => ({index, language, original: !index}))});
    await start(600);
    const usual = globalThis.fetch;
    (globalThis as {fetch: unknown}).fetch = jest.fn((u: string) => new Promise(done => setTimeout(() => done(usual(u)), 2000)));
    await act(async () => void activePlayer()!.setAudio('1'));
    await key('menu');
    await press('Less data');
    await act(async () => void activePlayer()!.seekTo(620));
    await wait(8000);
    expect(mockVideo.props.source.uri).toMatch(/v=h264-720&a=1/);
  });

  test('"Less data" the server has no room for: the film goes on, and is not taken for one that waits', async () => {
    mockServer.features = {};
    await open(film);
    await start(600);
    const uri = mockVideo.props.source.uri;
    (globalThis as {fetch: unknown}).fetch = jest.fn(async () => busy());
    await key('menu');
    await press('Less data');
    for (let i = 0; i < 60 && !said().includes('A lighter picture'); i++) await wait(1000);
    expect(said()).toContain('A lighter picture is not possible right now');
    expect(mockVideo.props.source.uri).toBe(uri);
    const before = mockPlayed.s;
    for (let i = 5; i < 25; i++) {
      await report(600 + i);
      await wait(1000);
    }
    expect(mockPlayed.s - before).toBeGreaterThan(10);
  });

  test('a picture that stands still is counted until it moves, or until the viewer pauses or gives up on it', async () => {
    const freezes = () => (telemetry.take()?.t || []).filter(t => t[0] === 'play_freeze').map(t => Math.round(t[1] / 500) / 2);
    const still = (on: boolean) => act(async () => mockVideo.props.onBuffer({isBuffering: on}));
    await open(film);
    telemetry.setScreen('tv:player');
    await start(600);
    freezes();
    await still(true);
    await wait(1500);
    await still(false);
    expect(freezes()).toEqual([1.5]);
    // paused to let it fill: a minute away from the TV is no freeze
    await still(true);
    await wait(4000);
    await key('pause');
    await wait(60000);
    await key('play');
    await still(false);
    expect(freezes()).toEqual([4]);
    // and left
    await still(true);
    await wait(6000);
    telemetry.setScreen('tv:detail', true); // (the navigator, as Back takes the film away)
    expect(freezes()).toEqual([6]);
  });

  test('the connection is gone for a moment: what was watched meanwhile is told when it is back', async () => {
    await open(film);
    await start(600);
    const seconds = async (from: number, n: number) => {
      for (let i = from; i < from + n; i++) {
        await report(600 + i);
        await wait(1000);
      }
    };
    await seconds(1, 10);
    const before = mockPlayed.s;
    mockPlayed.away = true;
    await seconds(11, 20);
    expect(mockPlayed.s).toBe(before);
    mockPlayed.away = false;
    await seconds(31, 6);
    expect(mockPlayed.s - before).toBeGreaterThan(20);
    expect(mockPlayed.s).toBeLessThan(38);
  });

  test('another language: from the same second in the form it plays in; refused, the old one stays', async () => {
    mockServer.state = {progress: {f1: {position: 900, duration: 6000}}};
    await open({...film, audioTracks: [{index: 0, language: 'eng', original: true}, {index: 1, language: 'fre'}]});
    await act(async () => mockVideo.props.onError({error: {errorString: 'decoder', errorCode: '1'}}));
    await wait(500);
    await start(0);
    const uri = mockVideo.props.source.uri;
    expect(uri).toContain('v=copy');
    const was = (globalThis as {fetch: unknown}).fetch;
    (globalThis as {fetch: unknown}).fetch = jest.fn(async () => ({...busy(), status: 500}));
    await key('up');
    await press('French');
    await wait(3000);
    expect(said()).toContain("That sound isn't ready yet");
    expect(mockVideo.props.source.uri).toBe(uri); // (and not the film's beginning)
    (globalThis as {fetch: unknown}).fetch = was;
    await press('French');
    await wait(1000);
    expect(mockVideo.props.source.uri).toMatch(/hls.f1.89\d.index.m3u8.v=copy&a=1/);
  });

  test('another language of a film that plays from the 1080p made overnight: this TV cannot show the file itself', async () => {
    await open({...film, play: {mode: 'transcode'}, prepared: {url: '/stream/prepared/f1?k=h264', kind: 'h264'}, audioTracks: [{index: 0, language: 'eng', original: true}, {index: 1, language: 'fre'}]});
    expect(mockVideo.props.source.uri).toContain('/stream/prepared/f1');
    await start(600);
    await key('up');
    await press('French');
    await wait(1000);
    expect(mockVideo.props.source.uri).toMatch(/hls.f1.602.index.m3u8.v=h264&a=1/);
  });

  test('two languages, one after the other, and the second refused: the tick is on the one that is heard', async () => {
    await open({...film, audioTracks: ['eng', 'fre', 'ger'].map((language, index) => ({index, language, original: !index}))});
    await start(600);
    const uri = mockVideo.props.source.uri;
    (globalThis as {fetch: unknown}).fetch = jest.fn(() => new Promise(r => setTimeout(() => r({...busy(), status: 500}), 2000)));
    await key('up');
    await press('French');
    await press('German');
    await wait(4000);
    expect(said()).toContain("That sound isn't ready yet");
    expect(mockVideo.props.source.uri).toBe(uri);
    expect(audioOn()).toContain('English');
  });

  test('the card: a lighter picture takes it away at once, and it is back when there is none', async () => {
    await open(film);
    await start(600);
    for (let i = 0; i < 12 && !said().includes('Try again'); i++) {
      await act(async () => mockVideo.props.onError({error: {errorString: 'x', errorCode: '1'}}));
      await wait(4000);
    }
    const was = (globalThis as {fetch: unknown}).fetch;
    (globalThis as {fetch: unknown}).fetch = jest.fn(() => new Promise(r => setTimeout(() => r({...busy(), status: 500}), 2000)));
    await press('Lighter picture');
    expect(said()).not.toContain('Playback stopped');
    await wait(3000);
    expect(said()).toContain('Playback stopped');
    (globalThis as {fetch: unknown}).fetch = was;
    await press('Lighter picture');
    await wait(500);
    expect(mockVideo.props.source.uri).toContain('v=h264-480');
    expect(said()).not.toContain('Playback stopped');
  });

  test('a place chosen while the film is being made again is where it comes back', async () => {
    await open(film);
    await start(600);
    await report(605, 0.5);
    const uri = mockVideo.props.source.uri;
    await act(async () => mockVideo.props.onBuffer({isBuffering: true}));
    await wait(24000);
    expect(mockVideo.props.source.uri).not.toBe(uri); // (the same source again, and still nothing)
    await act(async () => activePlayer()!.seekTo(1500));
    const again = mockVideo.props.source.uri;
    for (let i = 0; i < 50 && mockVideo.props.source.uri === again && !said().includes('Try again'); i++) await wait(1000);
    if (said().includes('Try again')) await press('Try again');
    mockVideo.seeks.length = 0;
    await act(async () => mockVideo.props.onLoad({duration: 6000, naturalSize: {}, audioTracks: [{selected: true}]}));
    expect(mockVideo.seeks.concat((mockVideo.props.source.startPosition || 0) / 1000)).toContain(1500);
  });

  test('a picture this TV cannot decode, and no room for the other way: "Try again" asks for that again, not for the file', async () => {
    await open(film);
    await start(600);
    const was = (globalThis as {fetch: unknown}).fetch;
    (globalThis as {fetch: unknown}).fetch = jest.fn(async () => ({...busy(), status: 500}));
    await wait(9000); // (film is there, and the picture stands)
    expect(said()).toContain('Playback stopped');
    (globalThis as {fetch: unknown}).fetch = was;
    await press('Try again');
    await wait(1000);
    expect(mockVideo.props.source.uri).toMatch(/hls.f1.60\d.index.m3u8.v=h264/);
  });

  test('the phone sets a film going that a page lies over: the TV comes back to the film first', async () => {
    mockServer.nextEpisode = next;
    const popTo = jest.fn();
    let covered = false;
    Object.assign(nav, {popTo, isFocused: () => !covered});
    try {
      await open(episode);
      await start(600);
      const phone = activePlayer()!;
      const does = (what: 'play' | 'pause' | 'toggle' | 'next') => act(async () => void phone[what]());
      await does('pause');
      await does('play');
      expect(popTo).not.toHaveBeenCalled();
      covered = true;
      await does('pause');
      expect(popTo).not.toHaveBeenCalled();
      for (const [i, what] of (['play', 'pause', 'toggle', 'next'] as const).entries()) {
        await does(what);
        expect(popTo).toHaveBeenCalledTimes([1, 1, 2, 3][i]);
      }
      expect(popTo).toHaveBeenLastCalledWith('Player', undefined, {merge: true});
      expect(nav.replace).toHaveBeenCalledWith('Player', expect.objectContaining({id: 'e5'}));
    } finally {
      Object.assign(nav, {isFocused: () => true});
    }
  });

  test('the phone while a panel of the app lies over the film: what it sets going is seen, and Stop takes the panel along', async () => {
    await open(film);
    await start(600);
    const phone = activePlayer()!;
    const over = () => act(async () => openReport('In the player: Dune'));
    await over();
    await act(async () => phone.pause());
    expect(overlayOpen()).toBe(true);
    await act(async () => phone.play());
    expect(overlayOpen()).toBe(false);
    await over();
    await act(async () => phone.stop());
    expect([overlayOpen(), nav.goBack.mock.calls.length]).toEqual([false, 1]);
  });

  test('a film that is over, or that cannot be played, is not playing on the phone either; Play there is "Try again"', async () => {
    await open(film);
    await start(5990);
    expect(activePlayer()!.now()?.paused).toBe(false);
    await act(async () => mockVideo.props.onEnd());
    await wait(300);
    expect(activePlayer()!.now()?.paused).toBe(true);
    await act(async () => activePlayer()!.seekTo(1200));
    await wait(1000);
    expect(activePlayer()!.now()?.paused).toBe(false);
    await close();
    await open(film);
    for (let i = 0; i < 6 && !said().includes('Try again'); i++) {
      await act(async () => mockVideo.props.onError({error: {errorString: 'decoder', errorCode: '1'}}));
      await wait(4000);
    }
    expect(said()).toContain('Try again');
    expect(activePlayer()!.now()?.paused).toBe(true);
    await act(async () => activePlayer()!.toggle());
    expect(nav.replace).toHaveBeenCalledWith('Player', expect.objectContaining({id: 'f1'}));
  });

  test('back to the best picture: the same track, the same speed, and stopping at the end', async () => {
    mockServer.features = {};
    await open({...film, audioTracks: [{index: 0, language: 'eng', original: true}, {index: 1}]});
    await start(600);
    await key('menu');
    for (const w of ['1.5', 'At the end', 'Less data']) await press(w);
    await wait(1000);
    expect(mockVideo.props.source.uri).toContain('v=h264-720');
    await start(0);
    await press('Best');
    expect(nav.replace).toHaveBeenCalledWith('Player', expect.objectContaining({rate: 1.5, sleepAt: 'end', remote: expect.objectContaining({audioIdx: 0})}));
  });

  test('the last word of the file that is left is not counted from the new stream\'s beginning', async () => {
    mockServer.features = {};
    await open(film);
    await start(600);
    await key('menu');
    await press('Less data');
    await wait(500);
    expect(mockVideo.props.source.uri).toContain('v=h264-720');
    await report(601); // (still the file's own clock)
    expect(activePlayer()!.position()).toBeLessThan(700);
  });

  test('a history that could not be read is read again with the title: from then on the place is kept', async () => {
    mockServer.stateIfFresh = null;
    mockServer.state = () => Promise.reject(new Error('down'));
    let works = false;
    await open(film, {}, (id: string) => (works ? {...film, id} : Promise.reject(new Error('down'))));
    await wait(1500);
    works = true;
    mockServer.state = {progress: {}};
    await press('Try again');
    await wait(500);
    await start(600);
    await report(620);
    await wait(6000);
    expect(last('saveProgress')?.[2]).toBe(620);
  });

  test('the picture stands still: a nudge, the same source again, then the card; gone once it moves', async () => {
    await open(film);
    await start(600);
    await report(605, 0.5);
    const uri = mockVideo.props.source.uri;
    await act(async () => mockVideo.props.onBuffer({isBuffering: true}));
    await wait(9000);
    expect(mockVideo.seeks.pop()).toBeCloseTo(605, 0);
    await wait(15000);
    expect(mockVideo.props.source.uri).not.toBe(uri);
    expect(said()).not.toContain('Try again');
    expect(mockVideo.props.preventsDisplaySleepDuringVideoPlayback).toBe(true);
    await wait(30000);
    expect(said()).toContain('Try again');
    expect(mockVideo.props.preventsDisplaySleepDuringVideoPlayback).toBe(false); // (nobody there: not lit all night)
    await act(async () => mockVideo.props.onBuffer({isBuffering: false}));
    for (let i = 0; i < 4; i++) {
      await report(606 + i);
      await wait(1000);
    }
    expect(said()).not.toContain('Try again');
    expect(mockVideo.props.preventsDisplaySleepDuringVideoPlayback).toBe(true);
    expect(mockFocus.on?.id).toBe('rest');
  });

  test('the same place again by itself; in the end a card, and Try again', async () => {
    await open(film);
    await start(600);
    const fail = () => act(async () => mockVideo.props.onError({error: {errorString: 'x', errorCode: '1'}}));
    const ways: string[] = [];
    for (let i = 0; i < 12 && !said().includes('Try again'); i++) {
      ways.push(mockVideo.props.source.uri.replace(/^http:..srv|&?[gi]=\d+/g, ''));
      await fail();
      await wait(4000);
      await act(async () => mockVideo.props.onLoad({duration: 6000, naturalSize: {}, audioTracks: [{selected: true}]}));
      await wait(100);
    }
    // (the file again, then the server's own picture of it)
    expect(ways).toEqual([expect.stringMatching(/^.stream.file/), expect.stringMatching(/^.stream.file/), expect.stringMatching(/^.stream.hls.*v=h264/)]);
    expect(said()).toContain('Try again');
    expect(mockFocus.on?.id).toContain('Try again');
  });

  test('a file this TV refuses goes on as the server\'s copy; a place far off is a new stream there', async () => {
    mockServer.state = {progress: {f1: {position: 900, duration: 6000}}};
    await open(film);
    await act(async () => mockVideo.props.onError({error: {errorString: 'decoder', errorCode: '1'}}));
    await wait(500);
    expect(mockVideo.props.source.uri).toMatch(/hls.f1.896.index.m3u8.v=copy/);
    await start(0); // (its own clock begins there)
    await key('up');
    await back();
    await key('left');
    await wait(1500);
    expect(mockVideo.props.source.uri).toMatch(/hls.f1.888.index.m3u8.v=copy/); // (ten seconds back, and the two it begins early)
    await start(0);
    await wait(6000);
    expect(last('saveProgress')?.[2]).toBeGreaterThan(888);
  });

  test('a film that is still being fetched: asked for at once, played when it has bytes', async () => {
    const stream = {id: 'torrent|abc|0', isTorrent: true, infoHash: 'abc', fileIdx: 0, title: 'Dune', type: 'movie', videoUrl: '/torrent/abc/0', transcodeBase: '/torrent/hls/abc/0', duration: 6000, imdbId: 'tt1160419'};
    mockServer.torrentStatus = {peers: 3, progress: 0.1, downloadSpeed: 2e6, ready: true};
    mockServer.torrentSubtitles = {subtitles: [{label: 'English', lang: 'en', url: '/web/en'}]};
    mockServer.torrentBye = {};
    await open({id: stream.id, title: 'Dune'}, {stream});
    expect(mockVideo.props.source.uri).toContain('/torrent/abc/0');
    await start();
    expect(said().replace('Hello there', '').trim()).toBe('');
    await key('up');
    expect(said()).toContain('English');
    await back();
    await key('menu');
    expect(said()).not.toContain('Less data');
  });

  test('a title that cannot be opened says so, and Back is there', async () => {
    await open({id: 'x', title: 'Lost'}, {}, () => Promise.reject(new Error('gone')));
    expect(said()).toContain("Can't reach Aurora");
    expect(mockFocus.on?.id).toContain('Try again');
  });

  test('an answer without words is said in words, not as the address that was asked', async () => {
    await open({id: 'x', title: 'Lost'}, {}, () => Promise.reject(new ApiError(503, '503 /api/item/x?profile=me')));
    expect(said()).toContain("Aurora didn't answer");
    expect(said()).not.toContain('/api/');
  });
});

test('the subtitles stand above a line of news, with the bar and without it', () => {
  const room = (st: object) => cueRoom({s: st} as never);
  expect(room({note: {text: 'This stops in a minute'}})).toBeGreaterThanOrEqual(room({}) + 50);
  expect(room({controls: true, note: {text: 'This stops in a minute'}})).toBeGreaterThanOrEqual(room({controls: true}) + 50);
});
