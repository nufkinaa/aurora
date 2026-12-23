// Which subtitles are on, and their lines: chosen, switched off and on, not to be had for a moment.
import {act} from 'react-test-renderer';
import {film, key, open, press, report, said, start, wait} from './player-rig';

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
