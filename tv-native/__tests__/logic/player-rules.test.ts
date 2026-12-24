// The player's rules shared with the website (playerRules.ts): what is next,
// the Up next card, "Still watching?", Skip intro / recap, a direct-play stall.
import {
  asleep,
  nextComes,
  nextSkipStartIn,
  NextEp,
  nextFile,
  oneOfEach,
  planUpNext,
  rangeOf,
  readNext,
  skippableAt,
  stallStep,
  upNextState,
  upNextWindow,
} from '../../src/playerRules';
import {fmtAirDate} from '../../src/detailLogic';

const lib: NextEp = {kind: 'library', id: 'e5', season: 1, episode: 5, name: 'Five', label: 'S1 E5 · Five'};
const str: NextEp = {kind: 'stream', imdbId: 'tt1', season: 1, episode: 5, name: 'Five', label: 'S1 E5 · Five'};

describe('the server’s answer', () => {
  test('an episode on disk, one that is not, and nothing', () => {
    expect(readNext({next: {kind: 'library', id: 'e5', showId: 's', season: 1, episode: 5, title: 'Five'}, why: 'adjacent'})).toEqual(lib);
    expect(readNext({next: {kind: 'stream', imdbId: 'tt1', season: 1, episode: 5, title: 'Five', released: null}})).toEqual(str);
    expect(readNext({next: null, why: 'series-end'})).toBeNull();
  });

  test('"Episode 5" is not a name worth printing', () => {
    expect(readNext({next: {kind: 'library', id: 'e5', season: 1, episode: 5, title: 'Episode 5'}})).toMatchObject({name: '', label: 'S1 E5'});
  });

  test('what is NOT an answer (an older server’s 404 body, junk) says so, so the caller falls back', () => {
    expect(readNext({error: 'Not found'})).toBeUndefined();
    expect(readNext(null)).toBeUndefined();
    expect(readNext('<html>')).toBeUndefined();
    expect(readNext({next: {kind: 'library', season: 1, episode: 5}})).toBeUndefined(); // no id
    expect(readNext({next: {kind: 'who-knows', id: 'x', season: 1, episode: 5}})).toBeUndefined();
  });

  test('the fallback for a server without the route is the old rule: the next file in the list', () => {
    const seasons = [{episodes: [{id: 'e4', season: 1, episode: 4, title: 'Four'}, {id: 'e8', season: 1, episode: 8, title: 'Eight'}]}];
    expect(nextFile(seasons, 'e4')).toEqual({kind: 'library', id: 'e8', season: 1, episode: 8, name: 'Eight', label: 'S1 E8 · Eight'});
    expect(nextFile(seasons, 'e8')).toBeNull();
    expect(nextFile(null, 'e4')).toBeNull();
    // (here in two versions: the other file of the same episode is not the next one)
    const twice = [{episodes: [{id: 'e4', season: 1, episode: 4}, {id: 'e4b', season: 1, episode: 4}, {id: 'e8', season: 1, episode: 8}]}];
    expect(nextFile(twice, 'e4')).toMatchObject({id: 'e8'});
    expect(nextFile(twice, 'e4b')).toMatchObject({id: 'e8'});
  });

  test('two files of one episode: the next one is the next episode, and the list has one line for it', () => {
    const files = [['a3', 3], ['b3', 3], ['a4', 4], ['b4', 4], ['a5', 5]].map(([id, episode]) => ({id: String(id), season: 1, episode: Number(episode)}));
    expect(nextFile([{episodes: files}], 'a3')).toMatchObject({id: 'a4'});
    expect(nextFile([{episodes: files}], 'b4')).toMatchObject({id: 'a5'});
    expect(oneOfEach(files, ['b4']).map(e => e.id)).toEqual(['a3', 'b4', 'a5']);
    expect(oneOfEach(files, ['a4', 'b3', 'b4']).map(e => e.id)).toEqual(['b3', 'a4', 'a5']);
  });
});

describe('the card for what comes next', () => {
  const base = {next: lib, autoplayPref: true, guest: false, asleep: false, found: true};

  test('an episode on disk starts by itself: soon when the credits were found, later when their place is a guess', () => {
    expect(planUpNext(base)).toEqual({still: false, countdown: 8});
    expect(planUpNext({...base, found: false})).toEqual({still: false, countdown: 15});
  });

  test('offered and nothing more: autoplay off, not on disk (never picked for the viewer), a guest', () => {
    const waits = {still: false, countdown: null};
    expect(planUpNext({...base, autoplayPref: false})).toEqual(waits);
    expect(planUpNext({...base, next: str})).toEqual(waits);
    expect(planUpNext({...base, guest: true})).toEqual(waits);
    // nothing was going to start: nobody is asked whether they are there
    expect(planUpNext({...base, autoplayPref: false, asleep: true})).toEqual(waits);
    expect(planUpNext({...base, next: str, asleep: true})).toEqual(waits);
  });

  test('Still watching? after two and a half hours without a touch, and never together', () => {
    const H = 3600000;
    expect(asleep({lastTouch: 0, now: 2 * H, together: false})).toBe(false);
    expect(asleep({lastTouch: 0, now: 3 * H, together: false})).toBe(true);
    expect(asleep({lastTouch: 0, now: 9 * H, together: true})).toBe(false);
    expect(planUpNext({...base, asleep: true})).toEqual({still: true, countdown: null});
  });

  test('none yet, and when it comes: the day within a week, else the date; a day gone by says nothing', () => {
    const now = new Date(2026, 11, 22, 12).getTime(); // a Tuesday
    const on = (d: Date) => nextComes({next: null, soon: {released: d.toISOString()}}, now);
    expect(on(new Date(2026, 11, 25, 12))).toBe('The next episode comes on Friday');
    expect(on(new Date(2027, 0, 9, 12))).toBe('The next episode comes on 9 January');
    expect(on(new Date(2026, 11, 1))).toBeNull();
    expect(nextComes({next: null}, now)).toBeNull();
    expect(nextComes(null, now)).toBeNull();
  });

  test('a plain date is that day west of Greenwich too, as in the calendar', () => {
    const env = jest.requireActual('vm').runInThisContext('process').env as Record<string, string | undefined>; // (jest's own is a copy)
    const was = env.TZ;
    env.TZ = 'America/New_York';
    try {
      const on = (released: string) => nextComes({next: null, soon: {released}}, Date.parse('2026-12-28T17:00:00Z'));
      expect(on('2027-01-01T00:00:00.000Z')).toBe('The next episode comes on Friday');
      expect(on('2027-01-15T00:00:00.000Z')).toBe('The next episode comes on 15 January');
      expect(on('2027-01-01T02:00:00.000Z')).toBe('The next episode comes on Thursday'); // (a real moment: 21:00 there)
      expect(fmtAirDate('1994-09-22T00:00:00.000Z')).toBe('22 Sep 1994');
      expect(fmtAirDate('1994-09-22T01:00:00.000Z')).toBe('21 Sep 1994');
      expect(fmtAirDate('soon')).toBe('');
    } finally {
      if (was === undefined) delete env.TZ;
      else env.TZ = was;
    }
  });
});

describe('when Up next is on', () => {
  test('the window scales with the runtime: 30 s at least, 90 s at most', () => {
    expect(upNextWindow(300)).toBe(30);
    expect(upNextWindow(1320)).toBe(66);
    expect(upNextWindow(3600)).toBe(90);
  });

  test('from the detected credits when there are any; else the window', () => {
    expect(upNextState(2512, 2700, 2520)).toBe('hold'); // 8 s before the credits
    expect(upNextState(2521, 2700, 2520)).toBe('show');
    expect(upNextState(2600, 2700, null)).toBe('hold'); // 100 s left, window 90
    expect(upNextState(2611, 2700, null)).toBe('show');
  });

  test('credits "starting" in the last five seconds are not credits', () => {
    expect(upNextState(2600, 2700, 2698)).toBe('hold');
  });

  test('going back out of the credits by more than 15 s takes the card away again', () => {
    expect(upNextState(2400, 2700, 2520)).toBe('retract');
    expect(upNextState(2510, 2700, 2520)).toBe('hold'); // just outside: neither shown anew nor retracted
  });

  test('an unknown length never shows it', () => {
    expect(upNextState(100, 0, null)).toBe('hold');
  });
});

describe('Skip intro / Skip recap', () => {
  const recap = {start: 0, end: 45};
  const intro = {start: 50, end: 110};

  test('the recap while inside it, else the intro', () => {
    expect(skippableAt(10, {recap, intro})).toEqual({kind: 'recap', range: recap});
    expect(skippableAt(60, {recap, intro})).toEqual({kind: 'intro', range: intro});
    expect(skippableAt(47, {recap, intro})).toBeNull();
    expect(skippableAt(200, {recap, intro})).toBeNull();
  });

  test('never in a range’s final second', () => {
    expect(skippableAt(44.5, {recap, intro: null})).toBeNull();
    expect(skippableAt(109.2, {recap: null, intro})).toBeNull();
  });

  test('a recap that overlaps the intro wins while inside it', () => {
    expect(skippableAt(55, {recap: {start: 40, end: 70}, intro})!.kind).toBe('recap');
  });

  test('a range starting before the next once-a-second report is looked at again exactly then', () => {
    expect(nextSkipStartIn(59.4, {recap: null, intro: {start: 60, end: 110}})).toBeCloseTo(0.6);
    expect(nextSkipStartIn(58.5, {recap: null, intro: {start: 60, end: 110}})).toBeNull(); // the next report comes first
    expect(nextSkipStartIn(60.2, {recap: null, intro: {start: 60, end: 110}})).toBeNull(); // already inside
    expect(nextSkipStartIn(4.5, {recap: {start: 5, end: 40}, intro: {start: 60, end: 110}})).toBeCloseTo(0.5);
    expect(nextSkipStartIn(4.5, {recap: null, intro: null})).toBeNull();
  });

  test('only a real range is used', () => {
    expect(rangeOf({start: 5, end: 60})).toEqual({start: 5, end: 60});
    expect(rangeOf({start: 60, end: 5})).toBeNull();
    expect(rangeOf({start: 'x', end: 5})).toBeNull();
    expect(rangeOf(null)).toBeNull();
  });
});

describe('a stall on direct play', () => {
  const none = {nudged: false, rebuilt: false, carded: false};
  test('nudge at 6 s, the source again at 20 s, the card at 45 s — one of each', () => {
    expect(stallStep(3000, none)).toBeNull();
    expect(stallStep(6000, none)).toBe('nudge');
    expect(stallStep(9000, {...none, nudged: true})).toBeNull();
    expect(stallStep(20000, {...none, nudged: true})).toBe('rebuild');
    expect(stallStep(30000, {...none, nudged: true, rebuilt: true})).toBeNull();
    expect(stallStep(45000, {...none, nudged: true, rebuilt: true})).toBe('card');
    expect(stallStep(90000, {nudged: true, rebuilt: true, carded: true})).toBeNull();
  });
});

describe('the stall marks’ clock (a slow start is not a stall)', () => {
  const {stallClockNew, stallClockOn, stallClockOff, stallClockFirstFrame, STALL_MARK_MS} = require('../../src/playerRules');
  test('buffering before the first frame never starts the clock, and never ends as a stall', () => {
    const c = stallClockNew();
    expect(stallClockOn(c, 1000)).toBe(false); // the start's wait
    stallClockFirstFrame(c); // 9 s later the picture shows
    expect(stallClockOff(c, 10000)).toBe(0); // the READY that ends the start: no stall-end
  });
  test('a start wait still open at the first frame does not carry over', () => {
    const c = stallClockNew();
    stallClockOn(c, 0);
    stallClockFirstFrame(c);
    expect(stallClockOff(c, 8000)).toBe(0);
  });
  test('after the first frame, buffering of 3 s or more is a stall, of its own length', () => {
    const c = stallClockNew();
    stallClockFirstFrame(c);
    expect(stallClockOn(c, 20000)).toBe(true);
    expect(stallClockOn(c, 21000)).toBe(true); // a repeat "on" keeps the first moment
    expect(stallClockOff(c, 20000 + 4500)).toBe(4500);
    expect(stallClockOn(c, 30000)).toBe(true);
    expect(stallClockOff(c, 30000 + STALL_MARK_MS - 1)).toBe(0); // a blink is not one
    expect(stallClockOff(c, 99999)).toBe(0); // off twice: nothing open
  });
});

describe('which episode is next, asked again while the player is open', () => {
  const {nextAnswerChanged, NEXT_REASK_BEFORE_END_S} = require('../../src/playerRules');
  test('an episode that landed on disk changes the answer (stream -> library)', () => {
    expect(nextAnswerChanged(str, lib)).toBe(true);
    expect(nextAnswerChanged(null, lib)).toBe(true);
    expect(nextAnswerChanged(lib, null)).toBe(true);
  });
  test('the same answer again is not a change (no card flicker)', () => {
    expect(nextAnswerChanged(lib, {...lib, name: 'Renamed', label: 'x'})).toBe(false);
    expect(nextAnswerChanged(str, {...str})).toBe(false);
    expect(nextAnswerChanged(null, null)).toBe(false);
    expect(nextAnswerChanged(lib, {...lib, id: 'e5b'})).toBe(true); // another copy
    expect(nextAnswerChanged(lib, {...lib, episode: 6})).toBe(true);
  });
  test('asked once near the end, before the Up next window of a normal episode', () => {
    expect(NEXT_REASK_BEFORE_END_S).toBeGreaterThanOrEqual(120);
  });
});

describe('Back in the player (backAction)', () => {
  const {backAction} = require('../../src/playerRules');
  const base = {onTop: true, menuOpen: false, upNext: false, chrome: false, playing: true};
  test('the web order: menu, Up next, the chrome, then leave', () => {
    expect(backAction({...base, menuOpen: true, upNext: true, chrome: true})).toBe('closeMenu');
    expect(backAction({...base, upNext: true, chrome: true})).toBe('dismissUpNext');
    expect(backAction({...base, chrome: true})).toBe('hideChrome');
    expect(backAction(base)).toBe('leave');
  });
  test('on a loading or error screen the first Back leaves', () => {
    expect(backAction({...base, chrome: true, playing: false})).toBe('leave');
  });
  // Mi TV 2026-10-18: a player under a second one (pushed from the home-screen row,
  // or X-Ray → a title → Play) had its chrome woken by every key and ate every Back
  test('a player that is not on top never takes Back', () => {
    expect(backAction({...base, onTop: false, chrome: true})).toBe('pass');
    expect(backAction({...base, onTop: false, menuOpen: true})).toBe('pass');
  });
});
