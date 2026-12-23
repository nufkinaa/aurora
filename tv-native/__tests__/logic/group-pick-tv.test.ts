// "Choose together" on the TV: the rules only its screen needs (src/groupPickTv.ts).
import * as T from '../../src/groupPickTv';
import type {GroupMember, GroupSession} from '../../src/groupPick';

const member = (o: Partial<GroupMember>): GroupMember => ({
  id: 'x|d', profileId: 'x', name: 'X', role: 'voter', app: 'phone', host: false, away: false, answered: 0, done: false, ...o,
});
const TV = member({id: 'elia|tv', profileId: 'elia', name: 'Elia', role: 'screen', app: 'tv', host: true});
const session = (o: Partial<GroupSession> = {}): GroupSession => ({
  code: 'ABCD', rev: 3, phase: 'swiping', round: 1, now: 1000000, createdAt: 0, expiresAt: 0,
  settings: {kind: 'movie', mood: 'funny', length: '90', limitSec: 180},
  host: {id: 'elia|tv', name: 'Elia', profileId: 'elia'},
  you: {id: 'elia|tv', profileId: 'elia', role: 'screen', host: true},
  members: [TV, member({id: 'dana|1', profileId: 'dana', name: 'Dana', answered: 2, done: true})],
  voters: 1, added: [],
  deck: [
    {key: 'a', title: 'A', type: 'movie', lib: true, id: 'lib-a'},
    {key: 'b', title: 'B', type: 'movie', lib: false, imdbId: 'tt2'},
  ],
  mine: {}, deadline: 1000000 + 90000, limitSec: 180,
  ...o,
});
const result = (o: Partial<GroupSession> = {}) =>
  session({
    phase: 'result',
    deadline: null,
    result: {
      method: 'best', index: 0, at: 0, why: 'done',
      picks: [
        {key: 'a', why: '2 of 2 said yes', yes: 2, maybe: 0, no: 0, missing: 0, of: 2, everyone: true, card: {key: 'a', title: 'A', type: 'movie', lib: true, id: 'lib-a'}},
        {key: 'b', why: '1 yes, 1 maybe', yes: 1, maybe: 1, no: 0, missing: 0, of: 2, everyone: false, card: {key: 'b', title: 'B', type: 'show', lib: false, imdbId: 'tt2'}},
      ],
    },
    ...o,
  });

test('which page is up', () => {
  const at = (o: Partial<GroupSession>) => T.roomStep(session(o), null);
  expect(T.roomStep(null, null)).toBe('lobby'); // the room is still opening
  expect(at({phase: 'lobby', deck: []})).toBe('lobby');
  expect(at({})).toBe('waiting'); // the TV as the screen
  expect(at({you: {id: 'elia|tv', profileId: 'elia', role: 'voter', host: true}})).toBe('swipe');
  expect(T.roomStep(result(), null)).toBe('result');
  expect(T.roomStep(result({result: {method: 'none', index: 0, at: 0, why: 'time', picks: []}}), null)).toBe('nomatch');
  expect(at({phase: 'chosen'})).toBe('chosen');
  expect(at({phase: 'ended', ended: {reason: 'Elia ended it'}})).toBe('closed');
  expect(T.roomStep(session(), '')).toBe('closed'); // the server no longer knows it
});

test('who is still answering, and how far', () => {
  const m = (name: string, o: Partial<GroupMember> = {}) => member({id: name, profileId: name, name, ...o});
  const s = session({members: [TV, m('Dana', {answered: 1}), m('Avi'), m('Ben', {away: true}), m('Noa', {done: true})]});
  expect(T.waitingFor(s, 'done')).toBe('Waiting for Dana and Avi');
  expect(T.waitingFor(session(), 'done')).toBe('Almost there');
  // somebody who answers on two devices: which one it waits for
  const twice = {...s, members: s.members.map(m => (m.name === 'Avi' ? {...m, name: 'Dana', label: 'Dana (TV)'} : m.name === 'Dana' ? {...m, label: 'Dana (phone)'} : m))};
  expect(T.waitingFor(twice, 'done')).toBe('Waiting for Dana (phone) and Dana (TV)');
  expect(s.members.map(x => T.shareOf(s, x))).toEqual([0, 0.5, 0, 0, 1]);
  expect(T.shareOf(session({phase: 'vibe'}), m('Dana', {vibed: true}))).toBe(1);
});

test('the pick: its facts, why it won, and a tie', () => {
  const r = result().result!;
  expect(T.pickSays(r.picks[0])).toBe('You both said yes');
  expect(T.pickSays({...r.picks[0], of: 4})).toBe('All 4 of you said yes');
  expect(T.pickSays(r.picks[1])).toBe('1 yes, 1 maybe');
  expect(T.isTie(r)).toBe(false);
  const [, b] = r.picks;
  expect(T.isTie({...r, picks: [b, {...b, key: 'c'}]})).toBe(true);
  expect(T.isTie({...r, index: 1, picks: [b, {...b, key: 'c'}]})).toBe(false);
  expect(T.cardFacts({key: 'a', title: 'A', type: 'movie', lib: true, year: 2021, runtime: 108})).toBe('Movie, 2021, 1h 48m');
  expect(T.cardFacts({key: 'a', title: 'A', type: 'show', lib: true, runtime: 50})).toBe('Show');
});

test('the arrow is the answer', () => {
  expect(['right', 'left', 'down', 'up', 'select'].map(T.verdictForKey)).toEqual(['yes', 'no', 'maybe', null, null]);
});

test("this box's answers count before the server says them back, and go once it has", () => {
  const s = session({mine: {a: 'yes'}});
  expect(T.mergeMine(s.mine, {b: 'no'})).toEqual({a: 'yes', b: 'no'});
  expect(T.mergeMine(s.mine, {a: null})).toEqual({}); // Undo, waiting for the server
  expect(T.withMine(s, {})).toBe(s);
  expect(T.withMine(s, {b: 'maybe'}).mine).toEqual({a: 'yes', b: 'maybe'});
  // the server has a: yes → it is settled; b is still on its way
  expect(T.settleLocal(s, {a: 'yes', b: 'no'})).toEqual({b: 'no'});
  // a take-back is settled once the server no longer has it
  expect(T.settleLocal(session({mine: {}}), {a: null})).toEqual({});
  expect(T.settleLocal(s, {a: null})).toEqual({a: null});
  // a new round: a card that left the deck is dropped
  expect(T.settleLocal(session({deck: [{key: 'z', title: 'Z', type: 'movie', lib: false}], mine: {}}), {a: 'yes'})).toEqual({});
});

test('Undo takes back the last card this box answered that still has an answer', () => {
  expect(T.undoTarget(['a', 'b'], {a: 'yes', b: 'no'})).toEqual({key: 'b', history: ['a']});
  expect(T.undoTarget(['a', 'b'], {a: 'yes'})).toEqual({key: 'a', history: []});
  expect(T.undoTarget([], {a: 'yes'})).toEqual({key: null, history: []});
});

test('Play: a library film plays now; a library series or a catalogue title opens its page', () => {
  const film = {key: 'a', title: 'A', type: 'movie' as const, lib: true, id: 'lib-a', poster: '/img/a'};
  expect(T.routeFor({kind: 'library', id: 'lib-a', type: 'movie'}, film)).toEqual({screen: 'Player', params: {id: 'lib-a', title: 'A'}});
  const show = {key: 's', title: 'S', type: 'show' as const, lib: true, id: 'lib-s', poster: '/img/s', imdbId: 'tt9', year: 2020};
  const toShow = T.routeFor({kind: 'library', id: 'lib-s', type: 'show'}, show);
  expect(toShow).toMatchObject({screen: 'Detail', params: {item: {id: 'lib-s', type: 'show', title: 'S', cover: '/img/s', source: 'downloaded', year: 2020}}});
  const cat = {key: 'tt2', title: 'B', type: 'movie' as const, lib: false, imdbId: 'tt2', poster: 'https://x/p.jpg'};
  expect(T.routeFor({kind: 'discover', imdbId: 'tt2', type: 'movie'}, cat)).toMatchObject({
    screen: 'Detail',
    params: {item: {id: 'tt2', imdbId: 'tt2', type: 'movie', poster: 'https://x/p.jpg', source: 'stream'}},
  });
  expect(T.routeFor(null, cat)).toBeNull();
});

test('the TV starts a chosen title once — as the screen, whoever pressed Play', () => {
  const chosen = session({phase: 'chosen', deadline: null, chosen: {key: 'a', by: 'Dana', card: {key: 'a', title: 'A', type: 'movie', lib: true, id: 'lib-a'}}});
  expect(T.chosenKey(chosen)).toBe('ABCD:1:a');
  expect(T.chosenKey(session())).toBeNull();
  // Dana pressed Play on her phone: the screen starts it
  expect(T.autoStart(chosen, null, null)?.key).toBe('a');
  // … once
  expect(T.autoStart(chosen, null, 'ABCD:1:a')).toBeNull();
  // the TV is a voter and a phone pressed Play, with no screen in the room: not here
  const voterTv = {...chosen, you: {id: 'elia|tv', profileId: 'elia', role: 'voter' as const, host: true}, members: [{...TV, role: 'voter' as const}]};
  expect(T.autoStart(voterTv, null, null)).toBeNull();
  // … unless it was pressed here
  expect(T.autoStart(voterTv, 'a', null)?.key).toBe('a');
  // a voter TV with another screen in the room: that screen plays it
  const otherScreen = {...voterTv, members: [...voterTv.members, member({id: 'web|1', profileId: 'avi', role: 'screen', app: 'web'})]};
  expect(T.autoStart(otherScreen, 'a', null)).toBeNull();
  expect(T.autoStart(session(), null, null)).toBeNull();
});

test('Back asks first only while the session is going', () => {
  expect(T.sessionLive(null, null)).toBe(false);
  expect(T.sessionLive(session({phase: 'lobby'}), null)).toBe(true);
  expect(T.sessionLive(session(), null)).toBe(true);
  expect(T.sessionLive(result(), null)).toBe(true);
  expect(T.sessionLive(session({phase: 'chosen'}), null)).toBe(false);
  expect(T.sessionLive(session({phase: 'ended'}), null)).toBe(false);
  expect(T.sessionLive(session(), 'gone')).toBe(false);
});
