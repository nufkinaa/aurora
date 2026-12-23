// Moving through the film with the remote: the ten seconds, the held key, and what the others are told.
import {act} from 'react-test-renderer';
import {back, episode, film, key, mockSent, mockServer, mockVideo, next, open, press, report, said, start, told, wait} from './player-rig';
import {seeking} from '../../src/telemetry';

const sought = () => mockVideo.seeks[mockVideo.seeks.length - 1];
/** A stream of the server's that comes: its first pictures are there. */
const comes = () =>
  act(async () => {
    mockVideo.props.onLoad({duration: 60, naturalSize: {}, audioTracks: [{selected: true}]});
    mockVideo.props.onBuffer({isBuffering: false});
  });
const converted = {...film, audio: {compatible: false}};
/** What the server answers when a stream is asked for; and how often a person's place was. */
const asked: string[] = [];
const answers = (status: number | null, base?: (sec: number) => number) => {
  asked.length = 0;
  (globalThis as {fetch: unknown}).fetch = async (u: string) => {
    const sec = /\/hls\/f1\/(\d+)\/.*seek=1/.exec(u);
    if (!sec) return {ok: true, status: 200, text: async () => '', headers: {get: () => null}};
    asked.push(sec[1]);
    if (status == null) return new Promise(() => {});
    return {ok: status < 300, status, headers: {get: (h: string) => (base && h === 'X-Aurora-Base' ? String(base(Number(sec[1]))) : null)}};
  };
};

describe('on its own', () => {
  const hold = async (dir: 'longLeft' | 'longRight', ms: number) => {
    await key(dir, 0);
    await wait(ms);
    await key(dir, 1);
  };

  test("the film's last word of the old place comes after the jump: the next press starts from the new one", async () => {
    await open(film);
    await start(1000);
    await hold('longRight', 3000);
    await wait(900);
    const to = sought();
    expect(to).toBeGreaterThan(1100);
    await report(1007); // (it was on its way when the jump was made)
    await key('left');
    await wait(1000);
    expect(sought()).toBeCloseTo(to - 10, 0);
  });

  test('RIGHT, then LEFT: the marker is back where it was, and no longer says +10 s', async () => {
    await open(film);
    await start(1000);
    await report(1005, 1); // (nothing loaded ahead: the presses are gathered)
    await key('right');
    expect(said()).toContain('+10 s');
    await key('left');
    expect(said()).toContain('16:45');
    expect(said()).not.toContain('10 s');
  });

  test('one press that says where: Skip intro, Start over: at once', async () => {
    mockServer.state = {progress: {f1: {position: 900, duration: 6000}}};
    mockServer.introAuto = {intro: {start: 890, end: 950}};
    await open({...film, showId: 's1'});
    await start(896);
    await press('Skip intro');
    expect(sought()).toBe(950);
    await press('Start over');
    expect(sought()).toBe(0);
  });

  test('a held key comes up: the film goes there at once; the marker keeps its picture for a press that corrects it', async () => {
    await open(film);
    await start(1000);
    await hold('longRight', 3000);
    expect(mockVideo.seeks).toHaveLength(1);
    const to = sought();
    expect(said()).toMatch(/\+\d+ min/);
    await key('left');
    expect(said()).toMatch(/\+\d+ min/);
    await wait(1500);
    expect(mockVideo.seeks).toHaveLength(2);
    expect(sought()).toBeCloseTo(to - 10, 0);
    expect(said()).toContain('Back to 16:44');
    await press('Back to 16:44');
    await wait(100);
    expect(sought()).toBeCloseTo(1004, 0);
  });

  test('a held key comes up and Back is pressed: the film is where it was', async () => {
    await open(film);
    await start(1000);
    await hold('longLeft', 3000);
    expect(sought()).toBeLessThan(940);
    await back();
    expect(sought()).toBeCloseTo(1004, 0);
    await wait(2000);
    expect(sought()).toBeCloseTo(1004, 0);
    expect(said()).not.toContain('Back to');
  });

  test('presses to a part that is not loaded: one seek, a third of a second after the last of them', async () => {
    await open(film);
    await start(1000);
    await report(1005, 1);
    await key('right');
    await key('right');
    await key('right');
    expect(mockVideo.seeks).toEqual([]);
    await wait(350);
    expect(mockVideo.seeks).toEqual([1035]);
    expect(said()).toContain('+30 s');
    await wait(1000);
    expect(mockVideo.seeks).toEqual([1035]);
    expect(said()).not.toContain('+30 s');
  });

  test('a stream of the server: gone to once the presses have stopped', async () => {
    await open({...film, play: {mode: 'transcode'}});
    await start(1000);
    expect(mockVideo.props.source.uri).toContain('/hls/');
    await report(1005, 1);
    mockVideo.seeks.length = 0;
    await key('right');
    await wait(550);
    expect(mockVideo.seeks).toEqual([]);
    await wait(250);
    expect(mockVideo.seeks).toHaveLength(1);
  });

  test('a film of three hours: RIGHT held from its beginning to its end, and nothing stops it on the way', async () => {
    await open({...film, duration: 10800});
    await start();
    await key('longRight', 0);
    for (let i = 5; i < 35; i++) {
      await wait(940);
      await report(i);
    }
    expect(mockVideo.seeks).toEqual([]);
    await key('longRight', 1);
    await wait(1000);
    expect(mockVideo.seeks).toHaveLength(1);
    expect(sought()).toBeGreaterThan(8000);
  });

  test("...nor does Skip intro come back for it", async () => {
    mockServer.introAuto = {intro: {start: 1000, end: 1060}};
    await open({...film, showId: 's1'});
    await start(1000);
    await press('Skip intro');
    await wait(500);
    expect(sought()).toBe(1060);
    await report(1005);
    expect(said()).not.toContain('Skip intro');
    await report(1061);
    expect(said()).not.toContain('Skip intro');
  });

  test('a converted film: the new part begins some seconds before the place that was asked for, and is known to from its first report on', async () => {
    mockServer.state = {progress: {f1: {position: 3004, duration: 6000}}};
    await open(converted);
    await start();
    answers(200, sec => sec - 8);
    await hold('longLeft', 3000);
    await wait(750);
    expect(asked).toHaveLength(1);
    await comes();
    await report(0.5);
    await key('right');
    await wait(1000);
    expect(sought()).toBeCloseTo(10.5, 1);
  });

  test('a held key lands beside the place it stopped at: the jump is over there, and not some seconds of film later', async () => {
    await open(film);
    await start(1000);
    await hold('longRight', 3000);
    expect(seeking()).toBe(true);
    await report(sought() - 5);
    expect(seeking()).toBe(false);
  });
});

describe('in a room', () => {
  const room = (state: object) => ({
    code: 'ABCD',
    you: 'h',
    item: {id: 'f1'},
    host: {id: 'h', name: 'Me'},
    members: [
      {id: 'h', name: 'Me'},
      {id: 'd', name: 'Dana'},
    ],
    now: Date.now(),
    state: {at: Date.now(), ...state},
  });
  const jumps = () => mockSent.filter(d => d.type === 'party_state' && d.kind === 'seek');
  // The server's answer to a jump: a start together, 400 ms ahead, for the one who jumped too.
  const echo = (position: number) => told('party_state', {code: 'ABCD', playing: true, position, at: Date.now() + 400, now: Date.now(), kind: 'seek', by: 'Me', self: true});
  const together = async (of: object = film, at = 1000) => {
    await open(of);
    await start(at);
    await key('menu');
    await press('Watch together');
    await press('Start with a code');
    await told('party_created', {party: room({playing: true, position: 1004})});
    await back();
    await back();
    await report(at + 5, 60);
    mockSent.length = 0;
    mockVideo.seeks.length = 0;
  };

  test('RIGHT three times quickly: the others are told once, of all three', async () => {
    await together();
    for (let i = 0; i < 3; i++) {
      await key('right');
      const j = jumps();
      if (j.length > i) await echo(j[j.length - 1].position);
    }
    await wait(1500);
    expect(jumps().map(d => Math.round(d.position))).toEqual([1035]);
  });

  test('a second jump right after the first is told too, and the film goes on playing', async () => {
    await together();
    await key('right');
    await wait(800);
    await echo(1015);
    await key('right');
    await key('select');
    await wait(100);
    expect(jumps().map(d => [Math.round(d.position), d.playing])).toEqual([
      [1015, true],
      [1025, true],
    ]);
  });

  test('paused while a long jump is still loading: the others stop at the place it goes to, not at the old one', async () => {
    mockServer.state = {progress: {f1: {position: 3004, duration: 6000}}};
    await together({...film, play: {mode: 'transcode'}}, 0); // (the server's stream begins at 3000)
    (globalThis as {fetch: unknown}).fetch = () => new Promise(() => {}); // (which is still being made at the new place)
    await key('longLeft', 0);
    await wait(3000);
    await key('longLeft', 1);
    await wait(900);
    const [to] = jumps().map(d => d.position);
    expect(to).toBeLessThan(2900);
    await echo(to);
    await wait(1500);
    await key('select');
    expect(mockVideo.props.paused).toBe(true);
    expect(mockSent.filter(d => d.kind === 'pause').map(d => d.position)).toEqual([to]);
  });

  test('a jump while everybody waits for one of them: the film goes on there, it does not stop for all', async () => {
    await together();
    await told('party_state', {code: 'ABCD', playing: false, position: 1006, at: Date.now(), now: Date.now(), kind: 'wait', waiting: ['Dana'], by: null});
    expect(said()).toContain('Dana');
    await wait(2000);
    await key('right');
    await wait(1000);
    expect(jumps().map(d => d.playing)).toEqual([true]);
  });

  test('somebody jumps, and this screen cannot get there now: it goes on where it was and takes nobody back', async () => {
    mockServer.state = {progress: {f1: {position: 3004, duration: 6000}}};
    await together(converted, 0);
    await report(60, 60);
    answers(404);
    await told('party_state', {code: 'ABCD', playing: true, position: 2000, at: Date.now() + 400, now: Date.now(), kind: 'seek', by: 'Dana'});
    await wait(8000);
    expect(said()).toContain("isn't ready yet");
    await comes();
    await wait(500);
    expect(sought()).toBeCloseTo(60, 0);
    expect(jumps()).toEqual([]);
  });

  test('the one who jumped cannot get there: the others come back too', async () => {
    mockServer.state = {progress: {f1: {position: 3004, duration: 6000}}};
    await together(converted, 0);
    await report(60, 60);
    answers(404);
    await key('longLeft', 0);
    await wait(3000);
    await key('longLeft', 1);
    await wait(750);
    await echo(jumps()[0].position);
    await wait(8000);
    await comes();
    await wait(500);
    expect(jumps().map(d => [Math.round(d.position), d.playing])).toEqual([
      [Math.round(jumps()[0].position), true],
      [3060, true],
    ]);
  });

  test('a long jump of a converted film: the server is asked for that part once, not again by its own echo or while the others wait', async () => {
    mockServer.state = {progress: {f1: {position: 3004, duration: 6000}}};
    await together(converted, 0);
    answers(null);
    await key('longLeft', 0);
    await wait(3000);
    await key('longLeft', 1);
    await wait(750);
    const [to] = jumps().map(d => d.position);
    await echo(to);
    await wait(4000);
    await told('party_state', {code: 'ABCD', playing: false, position: to + 3.6, at: Date.now(), now: Date.now(), kind: 'wait', waiting: ['Me'], by: null});
    await wait(1000);
    expect(asked).toHaveLength(1);
    // (somewhere else is another matter)
    await told('party_state', {code: 'ABCD', playing: true, position: 600, at: Date.now() + 400, now: Date.now(), kind: 'seek', by: 'Dana'});
    expect(asked).toHaveLength(2);
  });

  test('somebody jumps while they wait for this screen: it is waited for at the new place too', async () => {
    mockServer.state = {progress: {f1: {position: 3004, duration: 6000}}};
    await together(converted, 0);
    const waits = () => mockSent.filter(d => d.type === 'party_buffer').map(d => d.buffering);
    answers(null);
    await act(async () => mockVideo.props.onBuffer({isBuffering: true}));
    await wait(5000);
    expect(waits()).toEqual([true]);
    await told('party_state', {code: 'ABCD', playing: true, position: 2000, at: Date.now() + 400, now: Date.now(), kind: 'seek', by: 'Dana'});
    await wait(6000);
    expect(waits()).toEqual([true, true]);
    expect(mockSent.filter(d => d.type === 'party_buffer').pop()!.position).toBe(2000); // (not where it still stood)
  });

  test('...and its word that it waits, which crossed the jump on the way, is taken back when it is there', async () => {
    await together(film, 1000);
    const waits = () => mockSent.filter(d => d.type === 'party_buffer').map(d => d.buffering);
    await act(async () => mockVideo.props.onBuffer({isBuffering: true}));
    await wait(5000);
    await told('party_state', {code: 'ABCD', playing: true, position: 2000, at: Date.now() + 400, now: Date.now(), kind: 'seek', by: 'Dana'});
    await told('party_state', {code: 'ABCD', playing: false, position: 2000, at: Date.now(), now: Date.now(), kind: 'wait', waiting: ['Me'], by: null});
    await act(async () => mockVideo.props.onBuffer({isBuffering: false}));
    await wait(1500);
    expect(waits()).toEqual([true, false]);
  });

  test('an episode has ended, and somebody goes back into it: it plays there for all', async () => {
    mockServer.nextEpisode = next;
    await together(episode, 2900);
    await report(2999);
    await act(async () => mockVideo.props.onEnd());
    await wait(500);
    mockSent.length = 0;
    await key('rewind');
    await wait(1000);
    expect(jumps().map(d => d.playing)).toEqual([true]);
    await echo(jumps()[0].position);
    await wait(600);
    expect(mockVideo.props.paused).toBe(false);
  });
});
