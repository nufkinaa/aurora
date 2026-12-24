// The TV's player around the intro, the credits and the next episode: a press in the wrong moment, a
// count nobody watches, a server that is slow or away.
import {act} from 'react-test-renderer';
import {closeOverlay, openReport, overlayOpen} from '../../src/overlay';
import {activePlayer} from '../../src/remote/player';
import {back, close, drawn, episode, film, key, last, mockFocus, mockSent, mockServer, mockVideo, nav, next, open, press, report, said, show, start, told, wait} from './player-rig';

const atCredits = async () => {
  mockServer.nextEpisode = next;
  mockServer.introAuto = {credits: {start: 2900}};
  await open(episode);
  await start(2890);
  await report(2901);
};
const begun = expect.objectContaining({id: 'e5'});

describe('the intro', () => {
  test('its button pressed the moment it is there skips, though the film has not told its place since', async () => {
    mockServer.introAuto = {intro: {start: 20, end: 80}};
    await open(episode);
    await start(15.5); // (the last word of the film: 19.5)
    expect(said()).not.toContain('Skip intro');
    await wait(500);
    expect(said()).toContain('Skip intro');
    await key('select');
    await wait(600);
    expect(mockVideo.seeks.pop()).toBe(80);
    expect(said()).not.toContain('Skip intro');
    // gone past by a seek: a press on it, while it still stands there, does not bring the film back to its end
    await report(30);
    await act(async () => activePlayer()!.seekNow!(300));
    mockVideo.seeks.length = 0;
    await key('select');
    await wait(600);
    expect(mockVideo.seeks).toEqual([]);
  });

  test('a server that did not answer once is asked again', async () => {
    let asked = 0;
    mockServer.introAuto = () => (asked++ ? {intro: {start: 20, end: 80}} : Promise.reject(new Error('502')));
    await open(episode);
    await start(1);
    await wait(2500);
    await report(21);
    expect(said()).toContain('Skip intro');
  });
});

describe('the next episode counts', () => {
  test('and stands still while the film is paused, or another page is over it; then it goes on from there', async () => {
    await atCredits();
    await wait(2000);
    await key('playPause');
    expect(mockVideo.props.paused).toBe(true);
    const left = Number(/Play \((\d)\)/.exec(said())?.[1]);
    expect(left).toBeGreaterThan(3);
    await wait(60000);
    expect(said()).toContain(`Play (${left})`);
    await key('playPause');
    await wait(1000);
    const seen = nav.isFocused;
    nav.isFocused = () => false;
    await wait(60000);
    nav.isFocused = seen;
    expect(nav.replace).not.toHaveBeenCalled();
    await wait(1000 * left);
    expect(nav.replace).toHaveBeenCalledWith('Player', begun);
  });

  test('from where it stood, when the TV was at its own Home meanwhile (Android stops the clock there)', async () => {
    await atCredits();
    await wait(1000);
    jest.setSystemTime(Date.now() + 10 * 60000);
    await wait(2000);
    expect(nav.replace).not.toHaveBeenCalled();
    await wait(7000);
    expect(nav.replace).toHaveBeenCalledWith('Player', begun);
  });

  test('"Watch the credits" is one press, also when it landed while "How was it?" was asked', async () => {
    let asked = 0;
    mockServer.nextEpisode = () => (asked++ ? new Promise(r => setTimeout(() => r(next), 3000)) : {next: null});
    mockServer.mayAskHow = {ask: true};
    mockServer.introAuto = {credits: {start: 2900}};
    await open(episode);
    await start(2890);
    await report(2901);
    await wait(100);
    expect(said()).toContain('How was it?');
    await wait(3000);
    await report(2905);
    expect(said()).toContain('Next episode');
    await press('Watch the credits');
    expect(said()).not.toContain('Next episode');
    await wait(20000);
    expect(nav.replace).not.toHaveBeenCalled();
  });
});

test('together: the others are told which episode of what comes next', async () => {
  mockServer.nextEpisode = next;
  await open(episode);
  await start(300);
  await key('menu');
  await press('Watch together');
  await press('Start with a code');
  const both = [{id: 'h', name: 'Dana'}, {id: 'me', name: 'Me'}];
  await told('party_created', {party: {code: 'ABCD', item: {id: 'e4'}, host: both[0], you: 'h', members: both, now: Date.now(), state: {playing: true, position: 304, at: Date.now()}}});
  while (said().includes('Watch')) await back();
  await key('select');
  mockSent.length = 0;
  await press('Next episode');
  expect(mockSent.find(d => d.type === 'party_item')?.item).toMatchObject({id: 'e5', showTitle: 'Dark', season: 1, episode: 5, title: 'Five'});
  await close();
});

test('something wrong with a film: once it is told the film goes on, unless it stood still before', async () => {
  const tell = async () => {
    await key('menu');
    await press('Something wrong with this one?');
    await press('Something else');
    await wait(500);
    expect(overlayOpen()).toBe(true);
    expect(mockVideo.props.paused).toBe(true);
  };
  await open(film);
  await start();
  await tell();
  // (one sheet may bring the next)
  await act(async () => {
    closeOverlay();
    setTimeout(() => openReport('more'), 300);
  });
  await wait(1000);
  expect(mockVideo.props.paused).toBe(true);
  await act(async () => closeOverlay());
  await wait(700);
  expect(mockVideo.props.paused).toBe(false);
  await key('select');
  await tell();
  await act(async () => closeOverlay());
  await wait(1000);
  expect(mockVideo.props.paused).toBe(true);
});

test('what is like a film is asked for over its credits: there when the picture ends', async () => {
  mockServer.similar = {items: [{id: 'a', imdbId: 'tta', title: 'Film A', type: 'movie'}]};
  mockServer.mayAskHow = {ask: false};
  await open(film);
  await start(5890);
  expect(last('similar')).toBeUndefined();
  await report(5940);
  expect(last('similar')).toEqual(['movie', 'tt1160419', 'me']);
  await act(async () => mockVideo.props.onEnd());
  expect(said()).toContain('More like it');
});

test('the remote rests on "Next episode": what its start asks first is asked, once it rests', async () => {
  mockServer.nextEpisode = next;
  await open(episode);
  await start();
  await key('select');
  const on = (uiId: string) => act(async () => drawn().findAll(n => (n.type as unknown) === 'Focusable' && n.props.uiId === uiId)[0].props.node.requestTVFocus());
  await on('player.next');
  await wait(200);
  await on('player.settings.open');
  await wait(600);
  expect(last('start')?.[0]).toBe('e4');
  await on('player.next');
  await wait(600);
  expect(last('item')?.[0]).toBe('e5');
  expect(last('start')?.[0]).toBe('e5');
});

describe('the episodes beside the film', () => {
  const rows = () => drawn().findAll(n => (n.type as unknown) === 'Focusable' && n.props.uiId === 'player.episodes.pick').map(n => n.props.accessibilityLabel);

  const at = (position: number, more = {}) => ({position, duration: 3000, updatedAt: 1, ...more});

  test('drawn at once from what is known here; the places the server knows by now follow', async () => {
    await open(episode);
    await start();
    mockServer.itemThere = show;
    mockServer.stateKept = {progress: {e3: at(1000)}};
    mockServer.state = () => new Promise(r => setTimeout(() => r({progress: {e3: at(3000)}}), 1000));
    await key('down');
    await press('Episodes');
    expect(rows()).toEqual(['Name 3, episode 3', 'Name 4, episode 4, you are watching this one', 'Name 5, episode 5']);
    await wait(1100);
    expect(rows()[0]).toBe('Name 3, episode 3, watched');
  });

  test('one left in its credits is watched, as on its page', async () => {
    mockServer.state = {progress: {e3: at(2790, {finished: true}), e5: at(1000)}};
    await open(episode);
    await start();
    await key('down');
    await press('Episodes');
    await wait(100);
    expect(rows()).toEqual(['Name 3, episode 3, watched', 'Name 4, episode 4, you are watching this one', 'Name 5, episode 5']);
  });

  test('one that is here in two versions is one line: what plays, or what was chosen', async () => {
    const file = (id: string, n: number) => ({id, season: 1, episode: n, title: `Name ${n}`});
    const twice = {...show, seasons: [{number: 1, episodes: [file('e3', 3), file('e4', 4), file('e4b', 4), file('e5', 5), file('e5b', 5)]}], chosenVersions: ['e5b']};
    await open({...episode, id: 'e4b'}, {}, (id: string) => (id === 's1' ? twice : {...episode, id}));
    await start();
    await key('down');
    await press('Episodes');
    await wait(100);
    expect(rows()).toEqual(['Name 3, episode 3', 'Name 4, episode 4, you are watching this one', 'Name 5, episode 5']);
    await press('Name 5');
    expect(nav.replace).toHaveBeenCalledWith('Player', expect.objectContaining({id: 'e5b'}));
  });
});

// ---- the end once more ---------------------------------------------------------------------------------------
const part2 = {next: {kicker: 'Next', position: 2, total: 3, entry: {title: 'Dune: Part Two', type: 'movie', cover: '/img/two', onServer: {id: 'f2', type: 'movie'}}}};
const both = [{id: 'h', name: 'Dana'}, {id: 'me', name: 'Me'}];
const room = (you: string, id: string) => ({code: 'ABCD', item: {id}, host: both[0], you, members: both, now: Date.now(), state: {playing: true, position: 304, at: Date.now()}});
const over = async () => {
  await act(async () => mockVideo.props.onEnd());
  await wait(300);
};

describe('a server that was away over the credits', () => {
  let away = true;
  const unlessAway = (then: unknown) => () => (away ? Promise.reject(new Error('502')) : then);

  test('is asked again when the picture ends: how it was, and the next film of the series', async () => {
    away = true;
    mockServer.mayAskHow = unlessAway({ask: true});
    mockServer.franchiseNext = unlessAway(part2);
    await open(film);
    await start(5890);
    await report(5940);
    expect(last('franchiseNext')).toBeTruthy();
    expect(last('mayAskHow')).toBeTruthy();
    expect(said()).not.toContain('in the series');
    away = false;
    await over();
    expect(said()).toContain('How was it?');
    expect(said()).toContain('2 of 3 in the series');
  });

  test('and what is like a show, which is asked by the show\'s own number', async () => {
    away = false;
    mockServer.introAuto = {credits: {start: 2900}};
    mockServer.similar = {items: [{id: 'a', imdbId: 'tta', title: 'Show A', type: 'show'}]};
    await open(episode, {}, (id: string) => (id === 's1' ? unlessAway(show)() : {...episode, id}));
    await start(2890);
    away = true;
    await report(2950);
    away = false;
    await over();
    expect(said()).toContain('More like it');
  });
});

test('the bar that was there under a card goes by itself once the card is answered', async () => {
  await atCredits();
  await key('playPause');
  await wait(1000);
  await key('playPause');
  await wait(5000);
  await press('Watch the credits');
  await wait(8000);
  expect(said()).not.toContain('Settings');
  expect(mockFocus.on?.id).toBe('rest');
});

test('"Always skip for this show?": Back is a no, and the episode plays on', async () => {
  mockServer.introAuto = {intro: {start: 20, end: 80}};
  for (const n of [4, 5]) {
    await open({...episode, id: `q${n}`, showId: 's9', episode: n}, {}, (id: string) => ({...episode, id, showId: 's9', episode: n}));
    await start(20);
    await wait(900);
    await press('Skip intro');
    await wait(1000);
    if (n === 4) await close();
  }
  expect(said()).toContain('Always skip for this show?');
  expect(await back()).toBe(true);
  expect(said()).not.toContain('Always skip for this show?');
  expect(await back()).toBe(false);
});

describe('the next film of a series, together', () => {
  afterEach(() => told('party_ended', {code: 'ABCD'}));

  test('its own picture goes to the others, not the one of the film before it', async () => {
    mockServer.franchiseNext = part2;
    await open({...film, cover: '/img/one'});
    await start(300);
    await key('menu');
    await press('Watch together');
    await press('Start with a code');
    await told('party_created', {party: room('h', 'f1')});
    while (said().includes('Watch')) await back();
    await report(5990);
    await over();
    mockSent.length = 0;
    await press('Play (15)');
    expect(mockSent.find(d => d.type === 'party_item')?.item).toMatchObject({id: 'f2', title: 'Dune: Part Two', cover: '/img/two'});
  });

  test('somebody who does not lead presses Play: it says who starts it, and stays offered', async () => {
    mockServer.franchiseNext = part2;
    await open(film, {party: 'ABCD'});
    await told('party_joined', {party: room('me', 'f1')});
    await start(300);
    await report(5990);
    await over();
    expect(said()).toContain('2 of 3 in the series');
    await press('Play');
    expect(said()).toContain('starts when the host starts it');
    expect(said()).toContain('2 of 3 in the series');
    expect(nav.replace).not.toHaveBeenCalled();
  });
});

test('an answer that was not kept is told on the last screen too', async () => {
  mockServer.mayAskHow = {ask: true};
  mockServer.sayHow = () => Promise.reject(new Error('502'));
  await open(film);
  await start(5890);
  await over();
  await press('It was good');
  await wait(300);
  expect(said()).toContain("That wasn't kept. Try again from its page");
});

test('a child asks nobody in to watch together, as on the phone; one who is in a party sees who is there', async () => {
  mockServer.profiles = [{id: 'me', name: 'Me', kids: {age: 7}}];
  await open(film);
  await start();
  await key('menu');
  await wait(300);
  expect(said()).toContain('Something wrong with this one?');
  expect(said()).not.toContain('Watch together');
  await close();
  await open(film, {party: 'ABCD'});
  await told('party_joined', {party: room('me', 'f1')});
  await start(300);
  await key('menu');
  await wait(300);
  expect(said()).toContain('You are watching together');
  await told('party_ended', {code: 'ABCD'});
});
