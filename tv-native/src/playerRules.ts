// The player's small rules: what is next and when it is offered, what the skip button skips, what Back
// does, and when a standing picture is acted on.
import {airDay} from './when';

// The server says which is next. 'library' is on its disk and may start by itself; 'stream' is not: it is
// offered, and never started by itself.
export type NextEp =
  | {kind: 'library'; id: string; season: number; episode: number; name: string; label: string}
  | {kind: 'stream'; imdbId: string; season: number; episode: number; name: string; label: string};

const labelOf = (season: number, episode: number, name: string) => `S${season} E${episode}${name ? ` · ${name}` : ''}`;

/** Null: nothing is next. Undefined: that was no answer, and `nextFile` stands in. */
export const readNext = (answer: unknown): NextEp | null | undefined => {
  if (!answer || typeof answer !== 'object' || !('next' in (answer as object))) return undefined;
  const n = (answer as {next: unknown}).next as Record<string, unknown> | null;
  if (!n) return null;
  const season = Number(n.season);
  const episode = Number(n.episode);
  if (!Number.isFinite(season) || !Number.isFinite(episode)) return undefined;
  const name = typeof n.title === 'string' && !/^Episode \d+$/.test(n.title) ? n.title : '';
  if (n.kind === 'library' && typeof n.id === 'string' && n.id) {
    return {kind: 'library', id: n.id, season, episode, name, label: labelOf(season, episode, name)};
  }
  if (n.kind === 'stream' && typeof n.imdbId === 'string' && n.imdbId) {
    return {kind: 'stream', imdbId: n.imdbId, season, episode, name, label: labelOf(season, episode, name)};
  }
  return undefined;
};

/** Several files of one episode are one line: the one that plays, else the one this person chose, else the first. */
export const oneEach = <E extends {id: string; episode?: number}>(files: E[], playing: string, chosen: string[] = []): E[] => {
  const by = new Map<string | number, E>();
  for (const f of files) {
    const key = f.episode ?? f.id;
    const was = by.get(key);
    if (!was || f.id === playing || (chosen.includes(f.id) && was.id !== playing)) by.set(key, f);
  }
  return [...by.values()];
};

/** The next file of the show, which may skip an episode that is not on the disk. */
export const nextFile = (
  seasons: {episodes?: {id: string; season?: number; episode?: number; title?: string}[]}[] | null | undefined,
  id: string,
): NextEp | null => {
  const flat = (seasons || []).flatMap(s => s.episodes || []);
  const i = flat.findIndex(e => e.id === id);
  const same = (e: (typeof flat)[number]) => e.episode != null && e.episode === flat[i].episode && e.season === flat[i].season; // (another file of this one)
  const n = i >= 0 ? flat.slice(i + 1).find(e => !same(e)) : null;
  if (!n) return null;
  const season = Number(n.season) || 0;
  const episode = Number(n.episode) || 0;
  const name = n.title && !/^Episode \d+$/.test(n.title) ? n.title : '';
  return {kind: 'library', id: n.id, season, episode, name, label: labelOf(season, episode, name)};
};

/** A stream that goes nowhere: nobody shares it after 25 s, or nothing came after 45 s. */
const DEAD_SOURCE_PEERLESS_MS = 25000;
const DEAD_SOURCE_EMPTY_MS = 45000;
export const deadSource = ({elapsedMs = 0, peers = 0, progress = 0, everPlayed = false}: {elapsedMs?: number; peers?: number; progress?: number; everPlayed?: boolean}) =>
  !everPlayed && !(progress > 0) && ((elapsedMs >= DEAD_SOURCE_PEERLESS_MS && !(peers > 0)) || elapsedMs >= DEAD_SOURCE_EMPTY_MS);

/** The credits begin where the server found them (never in the last seconds, that is no find). */
export const creditsFound = (duration: number, creditsStart: number | null): creditsStart is number =>
  creditsStart != null && creditsStart > 0 && creditsStart < duration - 5;
/** Seconds before the next one starts: short when the credits were found and nothing is cut off, longer
 *  when their place is a guess. */
export const countdownFor = (found: boolean) => (found ? 8 : 15);
/** Nobody has touched the remote for this long, over however many films: ask before going on. Never when
 *  watching together. */
const AWAKE_MS = 2.5 * 3600 * 1000;
export const asleep = (o: {lastTouch: number; now: number; together: boolean}) => !o.together && o.now - o.lastTouch > AWAKE_MS;

/** The card for what comes next: "Still watching?", or an offer that starts by itself after `countdown`
 *  seconds (null: it waits). Only something on the server's disk starts by itself, only when the person
 *  wants that, and never for a guest: the one who leads moves everyone. */
export const planUpNext = (o: {next: NextEp; autoplayPref: boolean; guest: boolean; asleep: boolean; found: boolean}): {still: boolean; countdown: number | null} => {
  if (o.next.kind === 'stream' || !o.autoplayPref || o.guest) return {still: false, countdown: null};
  return o.asleep ? {still: true, countdown: null} : {still: false, countdown: countdownFor(o.found)};
};

/** None yet, but it is known when: "The next episode comes on Friday". */
export const nextComes = (answer: unknown, now = Date.now()): string | null => {
  const soon = (answer as {soon?: {released?: string | null} | null} | null)?.soon;
  const at = soon?.released ? new Date(soon.released) : null;
  if (!at || !(at.getTime() > now)) return null;
  const near = at.getTime() - now < 7 * 86400000;
  const day = airDay(soon!.released!);
  return `The next episode comes on ${near ? DAYS[day.getDay()] : `${day.getDate()} ${MONTHS[day.getMonth()]}`}`;
};
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The next one is offered from the credits on; where they were not found, from a place near the end
 *  that grows with the length. 'retract': someone went back out of them, and it is offered anew later. */
export const upNextWindow = (duration: number) => Math.max(30, Math.min(90, duration * 0.05));
export const upNextState = (content: number, duration: number, creditsStart: number | null): 'show' | 'hold' | 'retract' => {
  if (!duration) return 'hold';
  const win = creditsFound(duration, creditsStart) ? duration - creditsStart : upNextWindow(duration);
  const remaining = duration - content;
  if (remaining <= win) return 'show';
  if (remaining > win + 15) return 'retract';
  return 'hold';
};

export type Range = {start: number; end: number};
export const rangeOf = (x: unknown): Range | null => {
  if (!x || typeof x !== 'object') return null;
  const start = Number((x as {start?: unknown}).start);
  const end = Number((x as {end?: unknown}).end);
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? {start, end} : null;
};
/** What there is to skip now: never in its last second, a skip that goes nowhere reads as broken. */
export const skippableAt = (
  t: number,
  o: {recap: Range | null; intro: Range | null},
): {kind: 'recap' | 'intro'; range: Range} | null => {
  const inside = (x: Range | null): x is Range => !!x && t >= x.start && t < x.end - 1;
  if (inside(o.recap)) return {kind: 'recap', range: o.recap};
  if (inside(o.intro)) return {kind: 'intro', range: o.intro};
  return null;
};

/** Waits between asking again about an intro the server is still looking for. */
export const AUTO_ASK_MS = [2000, 2000, 3000, 3000, 5000, 5000, 5000, 10000, 10000, 10000, 15000, 15000, 30000, 30000, 30000];
/** Seconds until something to skip begins, when that is before the clock's next report. */
export const nextSkipStartIn = (
  t: number,
  o: {recap: Range | null; intro: Range | null},
  within = 1.2,
): number | null => {
  const ds = [o.recap, o.intro].filter((x): x is Range => !!x && x.start > t).map(x => x.start - t);
  const d = ds.length ? Math.min(...ds) : null;
  return d != null && d <= within ? d : null;
};

// A picture that stands still: nudged, handed over again, and then a card says so. One of each.
const STALL_NUDGE_MS = 6000;
const STALL_REBUILD_MS = 20000;
const STALL_CARD_MS = 45000;
type StallStep = 'nudge' | 'rebuild' | 'card' | null;
export const stallStep = (ms: number, done: {nudged: boolean; rebuilt: boolean; carded: boolean}): StallStep => {
  if (ms >= STALL_CARD_MS && !done.carded) return 'card';
  if (ms >= STALL_REBUILD_MS && !done.rebuilt) return 'rebuild';
  if (ms >= STALL_NUDGE_MS && !done.nudged) return 'nudge';
  return null;
};

// What is counted as a stall: three seconds without a picture after the first one. The wait before the
// first is the start, and is timed apart.
export const STALL_MARK_MS = 3000;
type StallClock = {tracked: boolean; since: number};
export const stallClockNew = (): StallClock => ({tracked: false, since: 0});
export const stallClockFirstFrame = (c: StallClock): void => {
  c.tracked = true;
  c.since = 0;
};
/** True when a stall may have begun. */
export const stallClockOn = (c: StallClock, now: number): boolean => {
  if (!c.tracked) return false;
  if (!c.since) c.since = now;
  return true;
};
export const stallClockFor = (c: StallClock, now: number): number => (c.tracked && c.since ? now - c.since : 0);
/** How long it lasted; 0 when it was too short to be one. */
export const stallClockOff = (c: StallClock, now: number): number => {
  const ms = c.tracked && c.since ? now - c.since : 0;
  c.since = 0;
  return ms >= STALL_MARK_MS ? ms : 0;
};

/** Which is next is asked once more this long before the end (s): it may have landed meanwhile. */
export const NEXT_REASK_BEFORE_END_S = 240;
export const nextAnswerChanged = (was: NextEp | null, now: NextEp | null): boolean => {
  if (!was || !now) return was !== now;
  if (was.kind !== now.kind || was.season !== now.season || was.episode !== now.episode) return true;
  return was.kind === 'library' && now.kind === 'library' ? was.id !== now.id : false;
};

/** Back closes the panel, then the card, then the bar, then leaves; before anything plays it leaves at
 *  once. A player under another screen passes it on. */
type BackAction = 'pass' | 'closeMenu' | 'dismissUpNext' | 'hideChrome' | 'leave';
export const backAction = (s: {onTop: boolean; menuOpen: boolean; upNext: boolean; chrome: boolean; playing: boolean}): BackAction => {
  if (!s.onTop) return 'pass';
  if (s.menuOpen) return 'closeMenu';
  if (s.upNext) return 'dismissUpNext';
  if (s.chrome && s.playing) return 'hideChrome';
  return 'leave';
};
