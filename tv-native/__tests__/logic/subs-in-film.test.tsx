// A subtitle inside the film: its lines are read out of the whole file, and come as they are found.
import {act} from 'react-test-renderer';
import {parseVtt} from '../../src/playback/cues';
import {film, key, mockServer, open, press, report, said, start, told, wait} from './player-rig';

type Row = {status: number; responseText: string; headers: Record<string, string>; url: string; gone: boolean; onprogress: () => void; onload: () => void; onerror: () => void};
const asked: Row[] = [];
class FakeXhr {
  status = 0;
  responseText = '';
  headers: Record<string, string> = {};
  url = '';
  gone = false;
  open(_: string, url: string) {
    this.url = url;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  send() {
    asked.push(this as never);
  }
  abort() {
    this.gone = true;
  }
}
beforeEach(() => {
  asked.length = 0;
  (globalThis as Record<string, unknown>).XMLHttpRequest = FakeXhr;
});
const comes = (x: Row, text: string) =>
  act(async () => {
    x.status = 200;
    x.responseText += text;
    x.onprogress();
  });
const ends = (x: Row, text = '') =>
  act(async () => {
    x.status = 200;
    x.responseText += text;
    x.onload();
  });
const inside = {...film, subtitles: [{label: 'English', lang: 'en', url: '/stream/embedded/f1/0', embedded: true}]};

/** The film is at this second, and the lines have been looked at. */
const at = async (t: number) => {
  await report(t);
  await wait(250);
};

test('what has been found is on the screen while the server reads on', async () => {
  await open(inside);
  expect(asked.map(x => x.url)).toEqual(['http://srv/stream/embedded/f1/0']);
  await start();
  await comes(asked[0], 'WEBVTT\n\n00:01.000 --> 00:09.000\nThe first line\n\n00:10.000 --> 00:20.000\nThe second line\n\n00:21.000 --> 00:30.000\nThe thi');
  await at(5);
  expect(said()).toContain('The first line');
  await wait(3000);
  // (nothing is being waited for)
  expect(said()).not.toContain('Getting the subtitles ready');
  await comes(asked[0], 'rd line\n\n00:31.000 --> 00:39.000\nThe');
  await at(22);
  expect(said()).toContain('The third line');
  await ends(asked[0], ' fourth line\n\n00:40.000 --> 00:50.000\nThe last line\n');
  await at(32);
  expect(said()).toContain('The fourth line');
  await at(41);
  expect(said()).toContain('The last line');
  expect(asked).toHaveLength(1);
});

test('nothing found yet for the place the film is at: it says so once', async () => {
  await open(inside);
  await start(600);
  await comes(asked[0], 'WEBVTT\n\n00:01.000 --> 00:09.000\nThe first line\n\n');
  await wait(3000);
  expect(said()).toContain('Getting the subtitles ready');
});

test('another one chosen meanwhile: the reading is let go', async () => {
  await open({...inside, subtitles: [...inside.subtitles, film.subtitles[1]]});
  await start();
  await key('up');
  await press('Hebrew');
  expect(asked[0].gone).toBe(true);
  await comes(asked[0], 'WEBVTT\n\n00:01.000 --> 00:59.000\nThe first line\n\n');
  await at(6);
  expect(said()).toContain('שלום');
  expect(said()).not.toContain('The first line');
});

const at0 = (n: number) => `00:${String(n).padStart(2, '0')}.000`;
const file = (texts: string[]) => `WEBVTT\n\n${texts.map((t, i) => `${at0(i * 2 + 1)} --> ${at0(i * 2 + 3)}\n${t}\n`).join('\n')}`;

test('words that begin with an empty line, cut right there on the way: they are there', async () => {
  await open(inside);
  await start();
  const [here, rest] = file(['One', '\nTwo', 'Three']).split(/(?=\nTwo)/);
  await wait(1000);
  await comes(asked[0], `${here}\n`);
  await wait(1000);
  await comes(asked[0], rest.slice(1));
  await at(4);
  expect(said()).toContain('Two');
  await ends(asked[0]);
  await at(4);
  expect(said()).toContain('Two');
});

test('a Hebrew film that begins in English: its lines are read as Hebrew once it is all here', async () => {
  const whole = file(['Hello', 'Is anybody here?', 'FBI, פתחו', 'שלום', 'מי שם?', 'אני']);
  const half = whole.indexOf('שלום');
  await open(inside);
  await start();
  await wait(1000);
  await comes(asked[0], whole.slice(0, half));
  await wait(1000);
  await ends(asked[0], whole.slice(half));
  await at(6);
  expect(said()).toContain('\u200FFBI, פתחו');
});

describe('put in time by hand', () => {
  const [english] = inside.subtitles;
  const timed = (o: object) => ({...inside, subtitles: [{...english, timing: {verdict: 'moved', by: 'audio', words: 'Moved 1.0 s later', r: 0.6, ...o}}]});

  test('the server measures how far off it is, and leaves it: the own shift stays', async () => {
    await open(inside);
    await start();
    await ends(asked[0], file(['One', 'Two']));
    await key('up');
    await press('Not in time?');
    await press('Later');
    await press('Later');
    mockServer.item = timed({});
    await told('subtitle_sync', {id: 'f1'});
    expect(said()).toContain('1.0 s later');
    expect(said()).not.toContain('Back to how they came');
    // (somebody asked for it, here or on another device: now they are moved)
    mockServer.item = timed({resync: true});
    await told('subtitle_sync', {id: 'f1'});
    expect(said()).toContain('As it came');
    expect(said()).toContain('Back to how they came');
  });
});
