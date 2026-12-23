// Watching together, as the person with the remote meets it: where a film that joins the others is opened,
// how long it stands before it goes with them, and what is left of the party when one of them goes.
import {act} from 'react-test-renderer';
import {close, episode, film, key, mockSent, mockServer, mockVideo, nav, open, press, Props, report, said, settle, start, told, wait} from './player-rig';
import {createParty, party, sendPartyState} from '../../src/party';

const room = (state: object, o: object = {}) => ({
  code: 'ABCD',
  item: {id: 'f1'},
  host: {id: 'h', name: 'Dana'},
  you: 'me',
  members: [
    {id: 'h', name: 'Dana'},
    {id: 'me', name: 'Me'},
  ],
  now: Date.now(),
  state: {at: Date.now(), ...state},
  ...o,
});
/** The server's answer to the joining comes at once, as it does at home. */
const answers = (state: object, o: object = {}) => {
  mockSent.push = function (this: Props[], d: Props) {
    if (d.type === 'party_join') void told('party_joined', {party: room(state, o), ...(d.rejoin ? {rejoin: true} : {})});
    return Array.prototype.push.call(this, d);
  };
};
// (the title itself takes a moment longer than the word that one is in)
const opened = (item: Props) => open(item, {party: 'ABCD'}, () => new Promise(r => setTimeout(() => r(item), 40)));
const picture = async (duration = 6000) => {
  await act(async () => {
    mockVideo.props.onLoad({duration, naturalSize: {}, audioTracks: [{selected: true}]});
    mockVideo.props.onReadyForDisplay();
    mockVideo.props.onBuffer({isBuffering: false});
  });
  await wait(100);
};
const buffering = (on: boolean) => act(async () => mockVideo.props.onBuffer({isBuffering: on}));
const state = (kind: string, playing: boolean, position: number, o: object = {}) => told('party_state', {code: 'ABCD', kind, playing, position, at: Date.now(), now: Date.now(), by: null, ...o});
/** The server's streams that were started, by the second they begin at. */
const jobs = () => {
  const asked = (globalThis as Props).fetch.mock.calls.map((c: string[]) => /hls\/f1\/(\d+)\//.exec(c[0])?.[1]).filter(Boolean);
  return asked.filter((s: string, i: number) => s !== asked[i - 1]).map(Number);
};
/** What the others were told, without the clock's pings. */
const sent = () => mockSent.filter(d => d.type !== 'party_ping');

afterEach(() => {
  delete (mockSent as {push?: unknown}).push;
  // (what a player left behind on purpose, for the next one)
  Object.assign(party, {current: null, role: null, me: null, aside: false, fresh: false});
  nav.isFocused = () => true;
});

describe('joining a film that plays', () => {
  test('it is opened where the others will be, and waits there for them: nothing is sought', async () => {
    mockServer.tvTuning = {resumeAtSource: true};
    mockServer.state = {progress: {f1: {position: 3000, duration: 6000}}};
    const t0 = Date.now();
    answers({playing: true, position: 500});
    await opened(film);
    const at = mockVideo.props.source.startPosition / 1000;
    expect(at).toBeGreaterThan(502);
    expect(at).toBeLessThan(505);
    await wait(1500 - (Date.now() - t0));
    await picture();
    expect(mockVideo.props.paused).toBe(true);
    while (mockVideo.props.paused && Date.now() - t0 < 20000) await wait(50);
    const took = Date.now() - t0;
    expect(mockVideo.seeks).toEqual([]);
    expect(took).toBeLessThan(3400);
    // (the frame it stood on, at the second the others get there)
    expect(Math.abs(at - (500 + took / 1000))).toBeLessThan(0.4);
  });

  test.each([0, 1500])('a film that comes from the server, its picture there after %i ms: one stream, not a second one, and in step', async after => {
    const t0 = Date.now();
    answers({playing: true, position: 500});
    await opened({...film, videoUrl: null});
    await wait(after);
    await picture(60);
    expect(mockVideo.props.paused).toBe(true);
    while (mockVideo.props.paused && Date.now() - t0 < 20000) await wait(50);
    const took = Date.now() - t0;
    for (let i = 0; i < 6; i++) await report(i + 0.1);
    await wait(3000);
    expect(jobs()).toHaveLength(1);
    expect(Math.abs(jobs()[0] - (500 + took / 1000))).toBeLessThan(0.7); // (a stream begins at a whole second)
    expect(mockVideo.props.paused).toBe(false);
  });

  // (a copy begins on the picture's own keyframe before the second asked for, and its answer says where)
  test.each([2.6, 5])('a copy that begins %s s before the second asked for: it is not held although it is behind, and is in step', async early => {
    const t0 = Date.now();
    answers({playing: true, position: 500});
    const {fetch: was} = globalThis as Props;
    let base = 0;
    (globalThis as Props).fetch = async (u: string) => {
      const m = /hls\/f1\/(\d+)\//.exec(u);
      if (m) base = Number(m[1]) - early;
      return {...(await was(u)), headers: {get: (name: string) => (m && name === 'X-Aurora-Base' ? String(base) : null)}};
    };
    await opened({...film, play: {mode: 'remux', fps: 0}});
    await wait(500);
    await picture(60);
    let at = mockVideo.seeks.pop() ?? 0;
    for (let i = 0; i < 40; i++) {
      await wait(100);
      if (!mockVideo.props.paused) at += 0.1;
      if (i % 10 === 9) await act(async () => mockVideo.props.onProgress({currentTime: at, playableDuration: at + 20, seekableDuration: 60}));
    }
    expect(mockVideo.seeks).toEqual([]);
    expect(Math.abs(base + at - (500 + (Date.now() - t0) / 1000))).toBeLessThan(1);
  });

  test('the others stand: it is opened on their picture, and stands too', async () => {
    mockServer.tvTuning = {resumeAtSource: true};
    answers({playing: false, position: 700});
    await opened(film);
    await picture();
    expect(mockVideo.props.source.startPosition).toBe(700000);
    expect(mockVideo.seeks).toEqual([]);
    expect(mockVideo.props.paused).toBe(true);
  });
});

test('on to the next episode with the others, whose film was there first: it starts where they are by then', async () => {
  Object.assign(party, {current: room({playing: false, position: 0}, {item: {id: 'e4'}}), role: 'guest', me: 'me'});
  await open(episode, {party: 'ABCD'});
  await state('play', true, 0);
  await wait(2500);
  await picture();
  await wait(100);
  expect(mockVideo.props.paused).toBe(true);
  const held = mockVideo.seeks[mockVideo.seeks.length - 1];
  expect(held).toBeGreaterThan(4);
  expect(held).toBeLessThan(6);
});

describe('a player made anew in the party ("Picture: Best", "Try again")', () => {
  test('the others stand: it stands with them, and does not play on alone', async () => {
    Object.assign(party, {current: room({playing: false, position: 700}), role: 'guest', me: 'me'});
    await open(film, {party: 'ABCD'});
    await picture();
    await wait(1000);
    expect(mockVideo.props.paused).toBe(true);
  });

  test('they wait for this one: they are told as soon as its picture is there', async () => {
    Object.assign(party, {current: room({playing: false, position: 700}, {waiting: ['Me']}), role: 'guest', me: 'me'});
    await open(film, {party: 'ABCD'});
    await picture();
    await wait(2000);
    expect(sent()).toContainEqual({type: 'party_buffer', buffering: false, position: 700});
  });
});

describe('a party made from the title’s page, of a film begun before', () => {
  const made = async () => {
    const one = createParty({id: 'f1'} as never);
    await told('party_created', {party: room({playing: false, position: 0}, {you: 'h'})});
    await one;
    sendPartyState(false, 1200, 'sync'); // (where it was: src/phone/title/More.tsx)
    await told('party_update', {party: room({playing: false, position: 1200}, {you: 'h'}), joined: 'Me'});
  };
  beforeEach(() => {
    mockServer.state = {progress: {f1: {position: 1200, duration: 6000}}};
  });

  test('it begins with the film of the one who made it', async () => {
    await made();
    await open(film, {party: 'ABCD'});
    await picture();
    await wait(2000);
    expect(mockVideo.props.paused).toBe(false);
    expect(sent().pop()).toMatchObject({type: 'party_state', playing: true});
  });

  test('somebody pressed Pause before that film was there: it stands with them', async () => {
    await made();
    await open(film, {party: 'ABCD'});
    await state('pause', false, 1200, {by: 'Me'});
    await picture();
    await wait(2000);
    expect(mockVideo.props.paused).toBe(true);
  });
});

test('started while the film stands: the others are given the frame it stands on, and a player made anew stands there too', async () => {
  await open(film);
  await start(300);
  await wait(900);
  await key('select');
  await key('menu');
  await press('Watch together');
  mockSent.length = 0;
  await press('Start with a code');
  await told('party_created', {party: room({playing: false, position: 0}, {you: 'h'})});
  const {position, playing} = sent().find(d => d.type === 'party_state')!;
  expect(playing).toBe(false);
  expect(position).toBeGreaterThan(304.8);
  const {current, role, me} = party;
  await close();
  Object.assign(party, {current, role, me}); // ("Picture: Best" leaves nobody)
  await open(film, {party: 'ABCD', remote: {position}});
  await picture();
  await wait(1000);
  expect(mockVideo.props.paused).toBe(true);
});

describe('the film is over here, and nobody says any more where theirs is', () => {
  const over = async () => {
    answers({playing: true, position: 5980});
    await opened(film);
    await picture();
    await wait(4000);
    await report(5999, 1);
    await state('sync', true, 5999);
    await act(async () => mockVideo.props.onEnd());
    for (let i = 0; i < 20 && !said().includes('The end'); i++) await wait(250); // (its words come a moment later)
    expect(said()).toContain('The end');
    mockVideo.seeks.length = 0;
  };

  test('the last page stays', async () => {
    await over();
    await wait(60000);
    expect(mockVideo.seeks).toEqual([]);
    expect(said()).toContain('The end');
  });

  test('...also when the line was away for a moment', async () => {
    await over();
    await told('party_joined', {party: room({playing: true, position: 6004}), rejoin: true});
    await wait(5000);
    expect(mockVideo.seeks).toEqual([]);
    expect(said()).toContain('The end');
  });

  test('somebody goes back into it: along', async () => {
    await over();
    await state('seek', true, 5000, {at: Date.now() + 400, by: 'Dana'});
    expect(mockVideo.seeks).toEqual([5000]);
    expect(said()).not.toContain('The end');
  });
});

describe('the party is over', () => {
  const together = async (o: object = {}) => {
    answers({playing: true, position: 500}, o);
    await open(film, {party: 'ABCD'});
    await picture();
    await wait(4000);
    await report(504);
    mockSent.length = 0;
  };

  test('while everybody waited for somebody: the film goes on', async () => {
    await together();
    await state('wait', false, 505, {waiting: ['Dana']});
    expect(mockVideo.props.paused).toBe(true);
    await told('party_ended', {code: 'ABCD', reason: 'Dana ended the party'});
    expect(mockVideo.props.paused).toBe(false);
  });

  test('while it was held for a moment to start with them: the film goes on', async () => {
    await together();
    await state('seek', true, 900, {at: Date.now() + 400, by: 'Dana'});
    await told('party_ended', {code: 'ABCD', reason: 'Dana ended the party'});
    await wait(2000);
    expect(mockVideo.props.paused).toBe(false);
  });

  test('before this film was there: it plays', async () => {
    answers({playing: true, position: 500});
    await open(film, {party: 'ABCD'});
    await told('party_ended', {code: 'ABCD', reason: 'Dana ended the party'});
    await picture();
    await wait(8000);
    expect(mockVideo.props.paused).toBe(false);
  });

  test('somebody paused before: it stays paused', async () => {
    await together();
    await state('pause', false, 505, {by: 'Dana'});
    await told('party_ended', {code: 'ABCD', reason: 'Dana ended the party'});
    await wait(500);
    expect(mockVideo.props.paused).toBe(true);
  });

  test('"Try again" does not go back into it', async () => {
    mockServer.item = undefined;
    answers({playing: true, position: 500});
    await open(film, {party: 'ABCD'}, {...film, unavailable: {message: 'Its disk does not answer'}});
    await told('party_ended', {code: 'ABCD', reason: 'Dana ended the party'});
    await press('Try again');
    expect(nav.replace.mock.calls[0][1]).toMatchObject({id: 'f1', party: undefined});
  });
});

test('the answer comes when the film is out of sight: nothing sets it going there, and it lands on them when it is seen', async () => {
  const on: Record<string, () => void> = {};
  const was = nav.addListener;
  nav.addListener = ((name: string, fn: () => void) => ((on[name] = fn), () => {})) as never;
  await open(film, {party: 'ABCD'});
  await picture();
  await report(1);
  nav.isFocused = () => false;
  await act(async () => on.blur());
  mockSent.length = 0;
  await told('party_joined', {party: room({playing: true, position: 500})});
  await wait(5000);
  expect(mockVideo.props.paused).toBe(true);
  expect(sent().map(d => d.type)).toEqual(['party_aside']);
  nav.isFocused = () => true;
  answers({playing: true, position: 505});
  await act(async () => on.focus());
  await wait(2400);
  expect(mockVideo.props.paused).toBe(false);
  expect(mockVideo.seeks).toEqual([507]); // (two seconds ahead of them, held until they are there)
  nav.addListener = was;
});

describe('left before the server answered', () => {
  test('joining: nobody is there in this person’s name', async () => {
    await open(film, {party: 'ABCD'});
    await close();
    mockSent.length = 0;
    await told('party_joined', {party: room({playing: true, position: 500})});
    expect(party.current).toBeNull();
    expect(sent()).toEqual([{type: 'party_leave'}]);
  });

  test('starting one: it does not go on without anybody', async () => {
    await open(film);
    await start(300);
    await key('menu');
    await press('Watch together');
    await press('Start with a code');
    await close();
    mockSent.length = 0;
    await told('party_created', {party: room({playing: false, position: 0}, {you: 'h'})});
    expect(party.current).toBeNull();
    expect(sent()).toEqual([{type: 'party_leave'}]);
  });
});

test('"Start with a code" pressed twice: one party, and the code on the screen is its code', async () => {
  await open(film);
  await start(300);
  await key('menu');
  await press('Watch together');
  mockSent.length = 0;
  await press('Start with a code');
  await press('Start with a code');
  expect(sent().filter(d => d.type === 'party_create')).toHaveLength(1);
  expect(said()).not.toContain("didn't work");
  await told('party_created', {party: room({playing: false, position: 0}, {you: 'h'})});
  expect(said()).toContain('ABCD');
});

const leads = async (o: object = {}) => {
  await open(film);
  await start(300);
  await key('menu');
  await press('Watch together');
  await press('Start with a code');
  await told('party_created', {party: room({playing: true, position: 304}, {you: 'h', ...o})});
};
test('whose it is then, when the name is written from the right: the line still reads from the left', async () => {
  await leads({members: [{id: 'h', name: 'Dana'}, {id: 'me', name: 'נועה'}]});
  expect(said()).toContain('\u200eנועה has it then');
});

test('back in one’s own party after the app was closed: not "with" oneself', async () => {
  answers({playing: true, position: 500}, {you: 'h'});
  await open(film, {party: 'ABCD'});
  await picture();
  expect(said()).toContain('You are watching together');
});

describe('one whose film hangs', () => {
  test('the others went on without it: they are not stopped again every few seconds, and it comes to them when it can', async () => {
    answers({playing: true, position: 500});
    await open(film, {party: 'ABCD'});
    await picture();
    await wait(4000);
    await report(504);
    mockSent.length = 0;
    await buffering(true);
    await wait(3000);
    const asks = () => sent().filter(d => d.type === 'party_buffer' && d.buffering).length;
    expect(asks()).toBe(1);
    await state('wait', false, 505, {waiting: ['Me']});
    await wait(1000);
    await state('resume', true, 505, {at: Date.now() + 400, gaveUp: ['Me']});
    expect(said()).toContain('Going on without Me');
    await wait(7000);
    expect(asks()).toBe(1);
    await buffering(false);
    await wait(1500);
    expect(Math.max(...jobs(), ...mockVideo.seeks)).toBeGreaterThan(507);
    // (there again, by the file or by the server's stream: the next time it hangs they wait for it, as for anybody)
    const streamed = jobs().length > 0;
    await picture(streamed ? 60 : 6000);
    await report(streamed ? 1 : 514);
    await wait(6000);
    await buffering(true);
    await wait(8000);
    expect(asks()).toBe(2);
  });

  test('from the server, and somebody jumps: one new stream, not another one every three seconds', async () => {
    answers({playing: true, position: 500});
    await opened({...film, videoUrl: null});
    await picture(60);
    await wait(4000);
    await report(4);
    // (the stream there takes eleven seconds; the one who leads says every three where the film is)
    const f = (globalThis as Props).fetch;
    f.mockImplementation((made => async (u: string) => {
      await new Promise<void>(r => setTimeout(r, 11000));
      return made(u);
    })(f.getMockImplementation()));
    const before = jobs().length;
    const at = Date.now();
    await state('seek', true, 2000, {at: at + 400, by: 'Dana'});
    for (let i = 0; i < 3; i++) {
      await wait(3000);
      await state('sync', true, 2000 + (Date.now() - at - 400) / 1000, {by: 'Dana'});
    }
    await settle();
    expect((globalThis as Props).fetch.mock.calls.filter((c: string[]) => c[0].includes('seek=1')).length - before).toBe(1);
  });
});
