// Which subtitles are on, and their lines: chosen, switched off and on, not to be had for a moment.
import {act} from 'react-test-renderer';
import {setPersonPref} from '../../src/personSync';
import {close, film, key, mockServer, mockVideo, open, press, report, said, start, told, wait} from './player-rig';

const HE = 'WEBVTT\n\n00:00.000 --> 00:59.000\nשלום\n';
const EN = 'WEBVTT\n\n00:00.000 --> 00:59.000\nHello there\n';
type Answer = {ok: boolean; status: number; text: () => Promise<string>};
const answer = (text: string): Answer => ({ok: true, status: 200, text: async () => text});
/** What the server says to each subtitle file; every one asked for is noted. */
let asked: string[] = [];
const files = (say: (url: string) => Answer | Promise<Answer>) => {
  asked = [];
  (globalThis as Record<string, unknown>).fetch = jest.fn((u: string) => {
    if (!/subtitle/.test(u)) return Promise.resolve(answer('#EXTM3U\n#EXTINF:6,\n0.ts\n'));
    asked.push(u);
    return new Promise(r => r(say(u)));
  });
};
const both = (u: string) => answer(/he(\?|$)/.test(u) ? HE : EN);
const pick = async (label: string) => {
  await key('up');
  await press(label);
  await wait(300);
};

describe('one that was on before', () => {
  test('is there again at once, before the server has answered', async () => {
    files(both);
    await open(film);
    await start();
    expect(said()).toContain('Hello there');
    await pick('Hebrew');
    expect(said()).toContain('שלום');
    files(() => new Promise<Answer>(() => {}));
    await press('English');
    await wait(300);
    expect(said()).toContain('Hello there');
    // (and read again: it may have been put in time since)
    expect(asked).toHaveLength(1);
  });

  test('Off and on again with no line to the server: the lines are there, and nothing is said', async () => {
    files(both);
    await open(film);
    await start();
    await pick('Off');
    expect(said()).not.toContain('Hello there');
    files(() => Promise.reject(new TypeError('Network request failed')));
    await press('English');
    await wait(6000);
    await act(async () => {});
    await report(12);
    expect(said()).toContain('Hello there');
    expect(said()).not.toContain('stay as they were');
  });
});

describe('no line to the server for a moment', () => {
  const away = {
    'a server that starts again': () => Promise.reject(new TypeError('Network request failed')),
    'and the one before it that says so': (): Answer => ({ok: false, status: 502, text: async () => ''}),
  };
  test.each(Object.entries(away))('%s: the same subtitles come on when it is back', async (_, no) => {
    files(no);
    await open(film);
    await start();
    await wait(1000);
    files(both);
    await wait(8000);
    expect(said()).toContain('Hello there');
    expect(asked.every(u => /en$/.test(u))).toBe(true);
  });

  test('a file that is not there is passed over at once', async () => {
    files(u => (/en$/.test(u) ? {ok: false, status: 404, text: async () => ''} : both(u)));
    await open(film);
    await start();
    expect(said()).toContain('שלום');
    await wait(5000);
    expect(said()).not.toContain('Getting the subtitles ready');
  });

  test('gone for good: the next one after half a minute, as before', async () => {
    files(u => (/en$/.test(u) ? Promise.reject(new TypeError('Network request failed')) : both(u)));
    await open(film);
    await start();
    for (let t = 5; t < 40; t += 5) {
      await wait(5000);
      await report(t);
    }
    expect(said()).toContain('שלום');
  });
});

test('"Play on TV" in Hebrew, which is not here yet: what is chosen on the TV meanwhile stays when it lands', async () => {
  files(u => (/fr$/.test(u) ? answer(EN.replace('Hello there', 'Bonjour')) : both(u)));
  const [english, hebrew] = film.subtitles;
  const french = {label: 'French', lang: 'fr', url: '/stream/subtitle/fr'};
  await open({...film, subtitles: [english, french]}, {remote: {subLang: 'he'}});
  await start();
  await pick('French');
  mockServer.item = {...film, subtitles: [english, french, hebrew]};
  await told('subtitle_sync', {id: 'f1'});
  await wait(500);
  expect(said()).toContain('Hebrew'); // (in the list)
  expect(said()).toContain('Bonjour');
});

test('the film stops to fill up: the line on the screen stays, and none comes early when it goes on', async () => {
  // a line for every half second: "at 4", "at 4.5"
  files(() => answer(`WEBVTT\n\n${Array.from({length: 60}, (_, i) => `00:${(i / 2).toFixed(3).padStart(6, '0')} --> 00:${((i + 1) / 2).toFixed(3).padStart(6, '0')}\nat ${i / 2};\n`).join('\n')}`));
  await open(film);
  await start(); // (the last word of where it is: 4 s)
  await wait(900);
  expect(said()).toContain('at 4.5;');
  const fills = (isBuffering: boolean) => act(async () => mockVideo.props.onBuffer({isBuffering}));
  await fills(true);
  await wait(5000);
  expect(said()).toContain('at 4.5;');
  await fills(false);
  await wait(250);
  expect(said()).toContain('at 5;');
});

// The server listens to the film by itself, and serves the lines moved from then on.
describe('put in time by hand, and then by the server', () => {
  const [english, hebrew] = film.subtitles;
  const moved = {...film, subtitles: [{...english, timing: {verdict: 'moved', by: 'audio', words: 'Moved 1.0 s later', r: 0.6}}, hebrew]};
  const byHand = async () => {
    files(both);
    await open(film);
    await start();
    await key('up');
    await press('Not in time?');
    await press('Later');
    await press('Later');
    expect(said()).toContain('1.0 s later');
  };

  test('while it plays: the own shift goes, or they would be a second late', async () => {
    await byHand();
    mockServer.item = moved;
    await told('subtitle_sync', {id: 'f1'});
    expect(said()).toContain('As it came');
  });

  test('before the next evening: the same', async () => {
    await byHand();
    await close();
    await open(moved);
    await start();
    await key('up');
    await press('Not in time?');
    expect(said()).toContain('As it came');
  });

  test('found in time as they are, or moved before the shift was chosen: it stays', async () => {
    await byHand();
    mockServer.item = {...film, subtitles: [{...english, timing: {verdict: 'in-time', by: 'audio', words: 'Already in time', r: 0.6}}, hebrew]};
    await told('subtitle_sync', {id: 'f1'});
    expect(said()).toContain('1.0 s later');
    mockServer.item = moved;
    await told('subtitle_sync', {id: 'f1'});
    await press('Earlier');
    expect(said()).toContain('0.5 s earlier');
    await close();
    await open(moved);
    await start();
    await key('up');
    await press('Not in time?');
    expect(said()).toContain('0.5 s earlier');
  });
});

test('a stream whose first subtitle cannot be had from its provider: the next one at once', async () => {
  const stream = {id: 'torrent|abc|0', isTorrent: true, infoHash: 'abc', fileIdx: 0, title: 'Dune', type: 'movie', videoUrl: '/torrent/abc/0', transcodeBase: '/torrent/hls/abc/0', duration: 6000, imdbId: 'tt1160419'};
  mockServer.torrentStatus = {peers: 3, progress: 0.1, downloadSpeed: 2e6, ready: true};
  mockServer.torrentSubtitles = {subtitles: ['a', 'b'].map(x => ({label: `English ${x}`, lang: 'en', url: `/stream/subtitle/${x}`}))};
  mockServer.torrentBye = {};
  files(u => (/a$/.test(u) ? {ok: false, status: 502, text: async () => ''} : answer(EN)));
  await open({id: stream.id, title: 'Dune'}, {stream});
  await start();
  expect(said()).toContain('Hello there');
});

test('a film with no subtitles at all: the Hebrew that Aurora finds comes on, and says so', async () => {
  files(both);
  setPersonPref('subLang', 'he');
  let lands: (a: object) => void = () => {};
  mockServer.subtitlesFetch = () => new Promise(r => (lands = r));
  await open({...film, subtitles: []});
  await start();
  await act(async () => lands({tracks: [film.subtitles[1]]}));
  await wait(300);
  expect(said()).toContain('שלום');
  expect(said()).toContain('Hebrew subtitles are here');
});

test('another speed: no line comes before its time', async () => {
  files(() => answer('WEBVTT\n\n00:00.000 --> 00:05.700\nnow\n\n00:05.700 --> 00:59.000\ntoo early\n'));
  await open(film);
  await start(); // (the last word of where it is: 4 s)
  await key('menu');
  await press('1.5');
  await wait(250);
  expect(said()).toContain('now');
  expect(said()).not.toContain('too early');
});
