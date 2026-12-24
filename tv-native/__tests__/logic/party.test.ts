// The party as this app keeps it, against a server that answers late, twice or not at all.
type Msg = Record<string, any>;
jest.mock('../../src/realtime', () => {
  const line = {open: true, sent: [] as object[], hears: [] as unknown[], opens: new Set<() => void>(), hurried: 0};
  return {
    line,
    isOpen: () => line.open,
    hurry: () => void line.hurried++,
    send: (d: object) => line.open && !!line.sent.push(d),
    onMessage: (type: string, fn: unknown) => (line.hears.push([type, fn]), () => {}),
    onSocketOpen: (fn: () => void) => (line.opens.add(fn), () => line.opens.delete(fn)),
  };
});
const mockToasts: string[] = [];
jest.mock('../../src/toast', () => ({showToast: (t: string) => void mockToasts.push(t)}));
import {askMore, createParty, joinParty, leaveParty, onPartyState, onPartyUpdate, party, sendPartyState, serverNow} from '../../src/party';
import {startsIn} from '../../src/partySync';
import {clearProfileCaches} from '../../src/profileScope';
const mockLine = jest.requireMock('../../src/realtime').line as {open: boolean; sent: Msg[]; hears: [string, (d: Msg) => void][]; opens: Set<() => void>; hurried: number};

const hear = (type: string, d: Msg = {}) => mockLine.hears.forEach(([t, fn]) => t === type && fn({type, ...d}));
const opened = () => {
  mockLine.open = true;
  [...mockLine.opens].forEach(fn => fn());
};
const one = (code = 'ABCD', o: Msg = {}) => ({code, item: {id: 'f1'}, host: {id: 'h', name: 'Dana'}, you: 'me', members: [{id: 'h', name: 'Dana'}, {id: 'me', name: 'Me'}], now: Date.now(), state: {playing: true, position: 500, at: Date.now()}, ...o});
const types = () => mockLine.sent.map(d => d.type).filter(t => t !== 'party_ping');
const tick = async (ms = 0) => {
  jest.advanceTimersByTime(ms);
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const join = async (code = 'ABCD') => {
  const p = joinParty(code);
  hear('party_joined', {party: one(code)});
  await p;
  mockLine.sent.length = 0;
};

let day = 0; // (a day each: what one measured is long over in the next)
beforeEach(() => {
  jest.useFakeTimers({now: new Date(2026, 11, 23 + day++, 20).getTime()});
  mockLine.open = true;
  mockLine.hurried = 0;
  mockLine.sent.length = mockToasts.length = 0;
});
afterEach(() => {
  leaveParty();
  jest.advanceTimersByTime(20000);
  jest.useRealTimers();
});

test('asked for while there is no line: the line is tried at once, and the party is made as soon as it is there', async () => {
  mockLine.open = false;
  const made = createParty({id: 'f1', title: 'Dune'} as never);
  made.catch(() => {});
  expect(mockLine.hurried).toBe(1);
  await tick(300);
  opened();
  await tick();
  expect(types()).toEqual(['party_create']);
  hear('party_created', {party: one('ABCD', {you: 'h'})});
  expect((await made).code).toBe('ABCD');
});

test('no line, and none comes: that is said, a little later', async () => {
  mockLine.open = false;
  const said = createParty({id: 'f1', title: 'Dune'} as never).catch(e => e.message);
  await tick(3000);
  expect(await said).toBe('not connected to the server');
  expect(mockLine.sent).toEqual([]);
});

test('an answer that comes after the asking was given up: out of that party again', async () => {
  const said = joinParty('ABCD').catch(e => e.message);
  await tick(6000);
  expect(await said).toBe("the server didn't answer");
  hear('party_joined', {party: one()});
  expect(types()).toEqual(['party_join', 'party_leave']);
  expect(party.current).toBeNull();
  // (and the one asked for next is the one that is kept)
  mockLine.sent.length = 0;
  await join('EFGH');
  expect(party.current?.code).toBe('EFGH');
  expect(types()).toEqual([]);
});

test('one left for another before the server answered: its late answer is not taken for the other one', async () => {
  const first = joinParty('ABCD').catch(e => e.message);
  await tick(300);
  const second = joinParty('EFGH');
  expect(await first).toBe('replaced by a newer request');
  hear('party_joined', {party: one('ABCD')});
  await tick();
  expect(party.current).toBeNull();
  hear('party_joined', {party: one('EFGH')});
  expect((await second).code).toBe('EFGH');
  expect(types()).toEqual(['party_join', 'party_join']); // (going into the second is going out of the first)
});

test('two asked for while there is no line: only the last one is gone into', async () => {
  mockLine.open = false;
  const first = joinParty('ABCD').catch(e => e.message);
  const second = joinParty('EFGH');
  opened();
  await tick();
  expect(mockLine.sent.filter(d => d.type === 'party_join').map(d => d.code)).toEqual(['EFGH']);
  expect(await first).toBe('replaced by a newer request');
  hear('party_joined', {party: one('EFGH')});
  expect((await second).code).toBe('EFGH');
});

test('the profile was left while there was no line: the next one is not taken into its party', async () => {
  mockLine.open = false;
  const said = joinParty('ABCD').catch(e => e.message);
  clearProfileCaches();
  opened();
  await tick();
  expect(await said).toBe('replaced by a newer request');
  expect(types()).toEqual([]);
});

test('too late an answer for the one who leads: the others go on without this screen', async () => {
  const said = joinParty('ABCD').catch(e => e.message);
  await tick(6000);
  await said;
  hear('party_joined', {party: one('ABCD', {you: 'h'})});
  expect(mockLine.sent.pop()).toEqual({type: 'party_leave', handover: true});
});

test('the one who leads is signed out, or children mode comes on: the others go on', async () => {
  const p = joinParty('ABCD');
  hear('party_joined', {party: one('ABCD', {you: 'h'})});
  await p;
  clearProfileCaches();
  expect(party.current).toBeNull();
  expect(mockLine.sent.pop()).toEqual({type: 'party_leave', handover: true});
});

test('started on a box whose clock is two hours fast: its film is not taken for one that begins in two hours', async () => {
  const made = createParty({id: 'f1', title: 'Dune'} as never);
  const there = Date.now() - 7200e3;
  hear('party_created', {party: one('ABCD', {you: 'h', now: there})});
  await made;
  sendPartyState(true, 300, 'sync');
  const t0 = Date.now();
  await tick(20);
  hear('party_pong', {t0, now: there + 10});
  expect(startsIn(party.current!.state, serverNow())).toBeLessThan(100);
});

describe('pressed while there is no line', () => {
  const heard: object[] = [];
  let off = () => {};
  beforeEach(() => {
    heard.length = 0;
    off = onPartyState(d => heard.push(d));
  });
  afterEach(() => off());
  const back = async (ms: number) => {
    await tick(ms);
    opened();
    await tick(100);
    mockLine.sent.length = 0;
    hear('party_joined', {rejoin: true, party: one('ABCD', {state: {playing: true, position: 510, at: Date.now()}})});
  };

  test('Pause: it is everybody’s as soon as the line is back, and the film does not go on by itself', async () => {
    await join();
    mockLine.open = false;
    sendPartyState(false, 505, 'pause');
    await back(5000);
    expect(mockLine.sent.filter(d => d.type === 'party_state')).toMatchObject([{playing: false, position: 505, kind: 'pause'}]);
    expect(heard).toEqual([]);
    expect(party.current?.state).toMatchObject({playing: false, position: 505});
  });

  test('Play: from where this film is by then', async () => {
    await join();
    mockLine.open = false;
    sendPartyState(true, 505, 'play');
    await back(5000);
    const said = mockLine.sent.filter(d => d.type === 'party_state');
    expect(said).toMatchObject([{playing: true, kind: 'play'}]);
    expect(said[0].position).toBeCloseTo(510.1, 1);
  });

  test('long ago: nobody is taken back there', async () => {
    await join();
    mockLine.open = false;
    sendPartyState(false, 505, 'pause');
    await back(40000);
    expect(types()).toEqual([]);
    expect(heard).toHaveLength(1);
  });
});

test('somebody asked in while there is no line: asked when it is back, once', async () => {
  await join();
  mockLine.open = false;
  askMore(['noa']);
  askMore(['avi']);
  const rejoined = () => hear('party_joined', {rejoin: true, party: one('ABCD')});
  opened();
  rejoined();
  expect(mockLine.sent.filter(d => d.type === 'party_ask')).toEqual([{type: 'party_ask', to: ['noa', 'avi']}]);
  rejoined();
  expect(mockLine.sent.filter(d => d.type === 'party_ask')).toHaveLength(1);
});

test('the line goes twice in a moment: the place in the party is taken again on the second one too', async () => {
  await join();
  opened();
  await tick(100);
  expect(types()).toEqual(['party_join']);
  // (it went again before the answer came)
  await tick(900);
  opened();
  await tick(100);
  expect(types()).toEqual(['party_join', 'party_join']);
});

test('Play pressed while the party waits for somebody: nobody is waited for any more', async () => {
  await join();
  const seen: string[][] = [];
  const off = onPartyUpdate(p => seen.push(p.waiting || []));
  hear('party_state', {code: 'ABCD', kind: 'wait', playing: false, position: 510, at: Date.now(), waiting: ['Dana']});
  expect(party.current?.waiting).toEqual(['Dana']);
  sendPartyState(true, 510, 'play'); // (the server tells the others, and not the one who pressed)
  expect(party.current?.waiting).toEqual([]);
  expect(seen).toEqual([[]]);
  off();
});

test("joined on a box whose clock is wrong: where the others are is known from the answer itself", async () => {
  const p = joinParty('ABCD');
  const there = Date.now() - 7200e3; // (the server's clock)
  hear('party_joined', {party: one('ABCD', {now: there})});
  await p;
  expect(Math.abs(serverNow() - there)).toBeLessThan(50);
});

test.each([
  ['twenty seconds slow', 20e3],
  ['an hour fast', -3600e3],
])("this box's clock was %s and is put right during the party: the place is worked out from the new one at once", async (_, off) => {
  await join();
  const t0 = Date.now();
  await tick(10);
  hear('party_pong', {t0, now: t0 + off + 5});
  expect(Math.abs(serverNow() - Date.now() - off)).toBeLessThan(50);
  await tick(30000);
  jest.setSystemTime(Date.now() + off);
  const t1 = Date.now();
  await tick(40);
  hear('party_pong', {t0: t1, now: t1 + 20});
  expect(Math.abs(serverNow() - Date.now())).toBeLessThan(50);
});

test('a name written from the right: the line about it still reads from the left', async () => {
  await join();
  hear('party_update', {party: one(), joined: 'נועה'});
  hear('party_update', {party: one(), left: 'נועה'});
  hear('party_ended', {code: 'ABCD', reason: 'נועה ended the party'});
  expect(mockToasts).toEqual(['\u200eנועה joined the party', '\u200eנועה left the party', '\u200eנועה ended the party']);
});
