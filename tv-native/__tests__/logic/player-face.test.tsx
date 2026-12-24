// What the TV draws over the film, where two of its things meet: a line of news and the picture of
// another second, a card and the bar, the skip button and a button somebody is on his way to.
import {act} from 'react-test-renderer';
import {back, drawn, episode, film, key, mockFocus, mockServer, mockVideo, nav, next, open, press, report, said, start, told, wait} from './player-rig';
import {along} from '../../src/playback/face/Light';

const images = () => drawn().findAll(n => (n.type as unknown) === 'Image' && typeof n.props.source === 'object').map(n => n.props);
const seconds = (words: string) => words.split(':').reduce((n, x) => n * 60 + Number(x), 0);
const saved = {progress: {f1: {position: 900, duration: 6000}}};
const pictures = {ready: true, v: 1, interval: 10, w: 320, h: 180, cols: 10, rows: 10, count: 600, sheets: ['/a', '/b', '/c', '/d', '/e', '/f']};
const breaks = async () => {
  await act(async () => mockVideo.props.onError({error: {errorString: 'AudioSink', errorCode: '25001'}}));
  await wait(4000);
};
const series = {next: {kicker: 'Next', position: 2, total: 3, entry: {title: 'Dune: Part Two', type: 'movie', onServer: {id: 'f2', type: 'movie'}}}};

test('OK: the film is told at once, not with the drawing of the bar', async () => {
  await open(film);
  await start();
  await key('select');
  await key('select');
  expect(mockVideo.does).toEqual(['pause', 'resume']);
});

test('subtitles come with their first word and go with their last', async () => {
  (globalThis as {fetch?: unknown}).fetch = jest.fn(async () => ({ok: true, status: 200, text: async () => 'WEBVTT\n\n00:00:05.090 --> 00:00:06.310\nHello there\n', headers: {get: () => null}}));
  await open(film);
  await start();
  await act(async () => mockVideo.props.onProgress({currentTime: 5, playableDuration: 60, seekableDuration: 0}));
  await act(async () => void jest.advanceTimersByTime(80));
  expect(said()).not.toContain('Hello there');
  await act(async () => void jest.advanceTimersByTime(25));
  expect(said()).toContain('Hello there');
  await act(async () => void jest.advanceTimersByTime(1190));
  expect(said()).toContain('Hello there');
  await act(async () => void jest.advanceTimersByTime(30));
  expect(said()).not.toContain('Hello there');
});

test('and at twice the speed no later', async () => {
  (globalThis as {fetch?: unknown}).fetch = jest.fn(async () => ({ok: true, status: 200, text: async () => 'WEBVTT\n\n00:00:05.190 --> 00:00:08.000\nHello there\n', headers: {get: () => null}}));
  await open(film, {rate: 2});
  await start();
  await act(async () => mockVideo.props.onProgress({currentTime: 5, playableDuration: 60, seekableDuration: 0}));
  await act(async () => void jest.advanceTimersByTime(90));
  expect(said()).not.toContain('Hello there');
  await act(async () => void jest.advanceTimersByTime(20));
  expect(said()).toContain('Hello there');
});

describe('the marker', () => {
  test('the picture is centred on it and stays over the line, drawn there or moved by Android', () => {
    const left = (x: number) => along(x, 0, 800, 0.1, 0.9);
    expect([0, 0.02, 0.1, 0.5, 0.9, 0.95, 1].map(left)).toEqual([0, 0, 0, 400, 800, 800, 800].map(n => expect.closeTo(n, 6)));
    expect([0, 0.25, 1].map(x => along(x, -1000, 0))).toEqual([-1000, -750, 0]);
  });

  test('a held arrow shows the time and the picture of where it is, and then how much is left', async () => {
    mockServer.scrubIndex = pictures;
    await open(film);
    await start(900);
    await key('longRight', 0);
    const sheets = () => images().filter(x => /^\/[a-f]$/.test(x.source.uri));
    expect(said()).toMatch(/15:\d\d/);
    const was = {...sheets()[0].style};
    // (what Android moves the light and its sun by)
    const light = () => drawn().findAll(n => 'marks' in n.props)[0].props.x.v * 6000;
    await wait(2500);
    expect(sheets()).toHaveLength(1);
    expect(sheets()[0].style).not.toEqual(was);
    expect(seconds(/(\d+:)?\d+:\d\d/.exec(said())![0])).toBeGreaterThan(950);
    await key('longRight', 1);
    expect(Math.abs(light() - seconds(/(\d+:)?\d+:\d\d/.exec(said())![0]))).toBeLessThan(1.01);
    await wait(1500);
    expect(sheets()).toHaveLength(0);
    expect(light()).toBeCloseTo(mockVideo.seeks[0], 0);
    expect(said()).toContain('−'); // how much is left
    await wait(5000); // (a report from far off just after a jump is of the old place, and not believed)
    await report(3000);
    await key('right'); // (the bar comes anew, at the place of now)
    expect(drawn().findAll(n => 'marks' in n.props)[0].props.x.v).toBeCloseTo(3010 / 6000, 5);
  });

  test('"From 14:56, Start over" is away while the picture of another second stands there', async () => {
    mockServer.state = saved;
    mockServer.scrubIndex = pictures;
    await open(film);
    await start(896);
    expect(said()).toContain('Start over');
    await key('left');
    expect(said()).toContain('14:50');
    expect(said()).not.toContain('Start over');
    await wait(1200);
    expect(said()).toContain('Start over');
  });
});

test('the subtitles stand above the word that they were matched to the sound', async () => {
  mockServer.subtitleResync = {state: 'done', verdict: 'moved', by: 'audio', words: 'Moved 1.8 s later'};
  const foot = () => drawn().findAll(n => n.props.cues !== undefined && n.props.bottom != null)[0].props.bottom;
  await open(film);
  await start();
  const low = foot();
  await key('up');
  await press('Not in time?');
  await press('Match them to the sound');
  expect(said()).toContain('Moved 1.8 s later');
  await back();
  await back();
  expect(said()).toContain('Moved 1.8 s later');
  expect(foot()).toBeGreaterThan(low + 40);
  await wait(9000);
  expect(said()).not.toContain('Moved');
  expect(foot()).toBe(low);
});

test('the skip button leaves the focus to somebody who is at "Start over"', async () => {
  mockServer.state = {progress: {e4: {position: 60, duration: 3000}}};
  mockServer.introAuto = {intro: {start: 61, end: 140}};
  await open(episode);
  await start(55);
  expect(said()).toContain('Start over');
  const to = drawn().findAll(n => (n.type as unknown) === 'Focusable' && n.props.uiId === 'player.startover')[0];
  await act(async () => to.props.node.requestTVFocus());
  await report(62);
  expect(said()).toContain('Skip intro');
  expect(mockFocus.on?.id).toBe('Start over');
  await wait(6000);
  expect(said()).not.toContain('Start over');
  expect(mockFocus.on?.id).toBe('Skip intro');
});

describe('over the credits', () => {
  test('a pause while the next episode is offered: the bar does not stay over the credits afterwards', async () => {
    mockServer.nextEpisode = {next: {...next.next, kind: 'stream', imdbId: 'tt5753856'}};
    mockServer.introAuto = {credits: {start: 2900}};
    await open(episode);
    await start(2890);
    await report(2901);
    expect(said()).toContain('Get it');
    await key('playPause');
    await key('playPause');
    await wait(6000);
    await press('Watch the credits');
    await wait(8000);
    expect(said()).not.toContain('Settings');
  });

  test('the next film of a series: an open panel makes room for the card', async () => {
    mockServer.mayAskHow = {ask: false};
    mockServer.franchiseNext = series;
    await open(film);
    await start(5700);
    await key('menu');
    expect(said()).toContain('Watch together');
    await report(5960);
    await wait(500);
    await report(5961);
    expect(said()).toContain('Dune: Part Two');
    expect(said()).not.toContain('Watch together');
  });

  test('who would like it: a panel opened meanwhile makes room for the card', async () => {
    mockServer.mayAskHow = {ask: true};
    mockServer.sayHow = {};
    mockServer.recommendPeople = () => new Promise(r => setTimeout(() => r({people: [{id: 'd', name: 'Dana', state: 'ok'}]}), 2000));
    await open(film);
    await start(5700);
    await report(5960);
    await wait(500);
    await report(5961);
    await press('Loved it');
    await key('menu');
    expect(said()).toContain('Watch together');
    await wait(2500);
    expect(said()).toContain('Who would like it?');
    expect(said()).not.toContain('Watch together');
    expect(mockFocus.on?.id).toBe('Tell Dana');
  });

  test('an episode whose picture cannot be made leaves no empty box', async () => {
    mockServer.nextEpisode = next;
    mockServer.introAuto = {credits: {start: 2900}};
    await open(episode);
    await start(2890);
    await report(2901);
    const still = () => images().filter(x => x.source.uri === '/img/still/e5');
    expect(still()).toHaveLength(1);
    await act(async () => still()[0].onError?.());
    expect(still()).toHaveLength(0);
    expect(said()).toContain('Next episode');
  });
});

test('tried again after a while, it does not begin with "This one takes longer than usual"', async () => {
  let away = true;
  await open(film, {}, () => (away ? Promise.reject(new Error('Network request failed')) : new Promise(() => {})));
  await wait(30000);
  expect(said()).toContain('Try again');
  away = false;
  await press('Try again');
  expect(said()).not.toContain('longer than usual');
  await wait(2500);
  expect(said()).toContain('Getting it ready');
  await wait(12000);
  expect(said()).toContain('longer than usual');
});

describe('a film that cannot play', () => {
  test('its page has the remote: an arrow opens nothing that cannot be seen, and one Back leaves', async () => {
    await open(film);
    await act(async () => mockVideo.props.onReadyForDisplay()); // (the picture was there; the sound is refused)
    await wait(300);
    for (let i = 0; i < 6 && !said().includes("can't be played"); i++) await breaks();
    expect(mockFocus.on?.id).toBe('Try again');
    await key('up');
    await key('rewind');
    expect(mockVideo.seeks).toEqual([]);
    expect(await back()).toBe(false);
  });

  test('the play key on "Can\'t reach Aurora", then "Try again": the film plays', async () => {
    let away = true;
    await open(film, {}, () => (away ? Promise.reject(new Error('Network request failed')) : film));
    await wait(30000);
    expect(said()).toContain('Try again');
    await key('playPause');
    away = false;
    await press('Try again');
    await wait(1000);
    expect(mockVideo.props.paused).toBe(false);
  });
});

describe('Back closes only what can be seen', () => {
  const stops = async () => {
    for (let i = 0; i < 14 && !said().includes('Playback stopped'); i++) await breaks();
    expect(said()).toContain('Playback stopped');
  };

  test('paused before the first picture: it leaves', async () => {
    await open(film);
    await key('playPause');
    expect(await back()).toBe(false);
  });

  test('the card of a film that stopped, after the pause key: it leaves', async () => {
    await open(film);
    await start(600);
    await stops();
    await key('pause');
    expect(await back()).toBe(false);
  });

  test('the same over the credits, with "How was it?" under it', async () => {
    mockServer.mayAskHow = {ask: true};
    await open(film);
    await start(5700);
    await report(5960);
    await wait(500);
    await report(5961);
    expect(said()).toContain('How was it?');
    await stops();
    expect(await back()).toBe(false);
  });
});

test('who leads others leaves the last page with one Back: no question that nobody can read', async () => {
  const now = Date.now();
  await open(film);
  await start(300);
  await key('menu');
  await press('Watch together');
  await press('Start with a code');
  await told('party_created', {
    party: {
      code: 'ABCD',
      item: {id: 'f1'},
      host: {id: 'h', name: 'Me'},
      you: 'h',
      members: [
        {id: 'h', name: 'Me'},
        {id: 'd', name: 'Dana'},
      ],
      now,
      state: {at: now, playing: true, position: 304},
    },
  });
  await back();
  await back();
  await report(5999);
  await act(async () => mockVideo.props.onEnd());
  await wait(3000);
  expect(said()).toContain('The end');
  expect(await back()).toBe(false);
});

test('paused with the remote\'s own key while a panel is open: the focus stays in the panel', async () => {
  await open(film);
  await start();
  await key('up');
  expect(mockFocus.on?.id).toBe('English, chosen');
  await key('playPause');
  expect(mockVideo.props.paused).toBe(true);
  expect(mockFocus.on?.id).toBe('English, chosen');
  await back();
  await wait(300);
  expect(mockFocus.on?.id).toBe('Dune, paused');
});

test('"Keep watching" keeps the focus when the bar goes', async () => {
  await open(film, {sleepAt: Date.now() + 70000});
  await start();
  await wait(9000);
  expect(said()).toContain('This stops in a minute');
  await key('info');
  const to = drawn().findAll(n => (n.type as unknown) === 'Focusable' && n.props.uiId === 'player.sleep.off')[0];
  await act(async () => to.props.node.requestTVFocus());
  await key('up');
  expect(said()).toContain('Settings');
  await wait(6000);
  expect(said()).not.toContain('Settings');
  expect(mockFocus.on?.id).toBe('Keep watching');
  await key('select');
  expect(mockVideo.does).toEqual([]);
  await wait(70000);
  expect(nav.goBack).not.toHaveBeenCalled();
});

test('the film stopped, and a lighter picture cannot be had: it says so over the card', async () => {
  const foot = () => drawn().findAll(n => n.props.cues !== undefined && n.props.bottom != null)[0].props.bottom;
  await open(film);
  await start(600);
  for (let i = 0; i < 14 && !said().includes('Playback stopped'); i++) await breaks();
  await wait(5000);
  const low = foot();
  (globalThis as {fetch?: unknown}).fetch = jest.fn(async () => ({ok: false, status: 500, text: async () => '', headers: {get: () => null}}));
  await press('Lighter picture');
  await wait(500);
  expect(said()).toContain('Playback stopped');
  expect(said()).toContain('A lighter picture is not possible right now');
  expect(foot()).toBe(low + 60);
  await wait(5000);
  expect(said()).not.toContain('A lighter picture');
  expect(foot()).toBe(low);
});
