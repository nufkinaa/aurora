// The player's small rules that the website's player has too — next episode,
// Up next, "Still watching?", Skip intro / recap. PURE, no imports: the logic
// tests run this file as it is, and each rule names the website's lines
// (public/js/screens/player.js) it mirrors.

// ------------------------------------------------------------ what is next
// The server decides (GET /api/next-episode, src/media/nextep.js — one rule
// for the website and the TV): the REAL next episode. `library` = it is on
// disk, plays at once and may start by itself; `stream` = it is not on disk:
// it is offered ("Choose episode") and never started by itself.
export type NextEp =
  | {kind: 'library'; id: string; season: number; episode: number; name: string; label: string}
  | {kind: 'stream'; imdbId: string; season: number; episode: number; name: string; label: string};

const labelOf = (season: number, episode: number, name: string) => `S${season} E${episode}${name ? ` · ${name}` : ''}`;

/** The server's answer, read. `undefined` = that was not an answer at all (a
 *  server from before the route existed answers 404, or something else came
 *  back): the caller falls back to `nextFile`. `null` = nothing is next. */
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

/** The old rule, kept ONLY as the fallback for a server without the route:
 *  the next file in the library's own list (which can skip episodes that are
 *  not on disk — the reason the server's answer exists). */
export const nextFile = (
  seasons: {episodes?: {id: string; season?: number; episode?: number; title?: string}[]}[] | null | undefined,
  id: string,
): NextEp | null => {
  const flat = (seasons || []).flatMap(s => s.episodes || []);
  const i = flat.findIndex(e => e.id === id);
  const n = i >= 0 ? flat[i + 1] : null;
  if (!n) return null;
  const season = Number(n.season) || 0;
  const episode = Number(n.episode) || 0;
  const name = n.title && !/^Episode \d+$/.test(n.title) ? n.title : '';
  return {kind: 'library', id: n.id, season, episode, name, label: labelOf(season, episode, name)};
};

// ------------------------------------------------------------------ Up next
/** How long the card counts down before the next episode starts by itself. */
/** A torrent start going nowhere: nobody sharing the source after 25 s, or
 *  nothing at all after 45 s — the next source is tried (the site's
 *  playstart.js deadSource, the same numbers). */
export const DEAD_SOURCE_PEERLESS_MS = 25000;
export const DEAD_SOURCE_EMPTY_MS = 45000;
export const deadSource = ({elapsedMs = 0, peers = 0, progress = 0, everPlayed = false}: {elapsedMs?: number; peers?: number; progress?: number; everPlayed?: boolean}) =>
  !everPlayed && !(progress > 0) && ((elapsedMs >= DEAD_SOURCE_PEERLESS_MS && !(peers > 0)) || elapsedMs >= DEAD_SOURCE_EMPTY_MS);

export const UPNEXT_COUNTDOWN_SEC = 15;
/** How many episodes in a row may start BY THEMSELVES (the countdown ran out,
 *  nobody touched the remote in between) before the next one waits to be
 *  asked for (player.js :86 STILL_WATCHING_AFTER). */
export const STILL_WATCHING_AFTER = 3;

export type UpNextPlan = {
  /** the ordinary card, or "Still watching?" */
  card: 'upnext' | 'still';
  /** seconds to count down from; null = nothing starts by itself */
  countdown: number | null;
  /** the main button: Play now / Choose episode / Keep watching */
  primary: 'play' | 'choose' | 'keep';
  /** the server heard a scene after the credits: the card says so ("A scene
   *  follows the credits"); the countdown runs as for every other episode */
  scene: boolean;
};

/** What the card is, by the website's rule (player.js showUpNext):
 *   - it starts by itself only where "play" is unambiguous — an episode ON
 *     DISK — and the person's "play the next episode" setting is on;
 *   - a party GUEST never advances on their own (the host's move carries the
 *     room), so no countdown for them;
 *   - an episode not on disk needs a source picked: offered, never started;
 *   - after three in a row started by themselves with nobody touching
 *     anything: "Still watching?", and nothing starts until someone answers.
 *     Never in a watch party (the room decides together). */
export const planUpNext = (o: {
  next: NextEp;
  autoplayPref: boolean;
  inParty: boolean;
  guest: boolean;
  /** episodes that started by themselves, in a row, up to and including this one */
  autoRun: number;
  /** the server heard a scene after the credits (/api/intro/auto credits.scene) */
  scene?: boolean;
}): UpNextPlan => {
  // A scene after the credits no longer holds the countdown back (elia,
  // 2026-11-09: "bring back the 15-second Next episode countdown when the
  // credits are detected, on all clients"): the card counts down from the
  // credits as for any episode, and says a scene follows; "Watch credits"
  // stops it for whoever wants to see the scene.
  const scene = !!o.scene;
  if (o.next.kind === 'stream') return {card: 'upnext', countdown: null, primary: 'choose', scene};
  const autoplay = o.autoplayPref && !(o.inParty && o.guest);
  if (autoplay && !o.inParty && o.autoRun >= STILL_WATCHING_AFTER) return {card: 'still', countdown: null, primary: 'keep', scene};
  return {card: 'upnext', countdown: autoplay ? UPNEXT_COUNTDOWN_SEC : null, primary: 'play', scene};
};

/** The run of self-started episodes the NEXT player inherits: one more when
 *  this one ended by the countdown, none when a person chose (Play now, the
 *  Next button, Keep watching) — and a party's episodes are never counted. */
export const nextAutoRun = (o: {byCountdown: boolean; inParty: boolean; autoRun: number}): number =>
  o.byCountdown && !o.inParty ? o.autoRun + 1 : 0;

/** When Up next is on (player.js maybeUpNext): from the detected credits, else
 *  a window near the end that scales with the runtime (a fixed 30 s missed the
 *  long credits of hour-long episodes). 'retract' = the viewer went back out
 *  of the credits by more than 15 s: the card goes and is armed again. */
export const upNextWindow = (duration: number) => Math.max(30, Math.min(90, duration * 0.05));
export const upNextState = (content: number, duration: number, creditsStart: number | null): 'show' | 'hold' | 'retract' => {
  if (!duration) return 'hold';
  const win = creditsStart != null && creditsStart > 0 && creditsStart < duration - 5 ? duration - creditsStart : upNextWindow(duration);
  const remaining = duration - content;
  if (remaining <= win) return 'show';
  if (remaining > win + 15) return 'retract';
  return 'hold';
};

// ------------------------------------------------------- Skip intro / recap
export type Range = {start: number; end: number};
/** A usable range out of whatever the server sent. */
export const rangeOf = (x: unknown): Range | null => {
  if (!x || typeof x !== 'object') return null;
  const start = Number((x as {start?: unknown}).start);
  const end = Number((x as {end?: unknown}).end);
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? {start, end} : null;
};
/** What the Skip button would skip at this moment (player.js skippableNow):
 *  the recap while inside it, else the intro. Never in a range's final second
 *  — skipping to "one second from now" reads as a broken button. */
export const skippableAt = (
  t: number,
  o: {recap: Range | null; intro: Range | null},
): {kind: 'recap' | 'intro'; range: Range} | null => {
  const inside = (x: Range | null): x is Range => !!x && t >= x.start && t < x.end - 1;
  if (inside(o.recap)) return {kind: 'recap', range: o.recap};
  if (inside(o.intro)) return {kind: 'intro', range: o.intro};
  return null;
};

/** How long to wait before asking again about an episode whose intro the
 *  server is still working out (its answer says `pending`): the website's
 *  player.js AUTO_ASK_MS, the same list (about three minutes in all). */
export const AUTO_ASK_MS = [2000, 2000, 3000, 3000, 5000, 5000, 5000, 10000, 10000, 10000, 15000, 15000, 30000, 30000, 30000];
/** Seconds until the next skippable range starts, when that is within
 *  `within` s (the clock is reported once a second: a range that starts
 *  before the next report is looked at again exactly then); else null. */
export const nextSkipStartIn = (
  t: number,
  o: {recap: Range | null; intro: Range | null},
  within = 1.2,
): number | null => {
  const ds = [o.recap, o.intro].filter((x): x is Range => !!x && x.start > t).map(x => x.start - t);
  const d = ds.length ? Math.min(...ds) : null;
  return d != null && d <= within ? d : null;
};

// ------------------------------------------------- a stall on direct play
// The website's staged recovery (player.js :4704): a picture that stops with
// nothing said is nudged at 6 s, its source is handed over again at 20 s, and
// at 45 s a card says so and offers a way out. The TV did this for repackaged
// streams only; a file played as it is could sit on a spinner for ever.
export const STALL_NUDGE_MS = 6000;
export const STALL_REBUILD_MS = 20000;
export const STALL_CARD_MS = 45000;
export type StallStep = 'nudge' | 'rebuild' | 'card' | null;
/** The next step for a stall that has lasted `ms`, given what was already
 *  done for THIS stall. One of each per stall, in order. */
export const stallStep = (ms: number, done: {nudged: boolean; rebuilt: boolean; carded: boolean}): StallStep => {
  if (ms >= STALL_CARD_MS && !done.carded) return 'card';
  if (ms >= STALL_REBUILD_MS && !done.rebuilt) return 'rebuild';
  if (ms >= STALL_NUDGE_MS && !done.nudged) return 'nudge';
  return null;
};

// ---- the stall marks' clock (Player.tsx noteBuffering / noteFirstFrame) ----
// A stall is buffering that lasts three seconds or more AFTER the first frame.
// The wait before the first frame is the start (the first-frame mark times
// it): counting it made every slow start a "stall-end" as long as the wait.
export const STALL_MARK_MS = 3000;
export type StallClock = {tracked: boolean; since: number};
export const stallClockNew = (): StallClock => ({tracked: false, since: 0});
/** The first picture showed: from here on buffering is a stall; nothing before carries over. */
export const stallClockFirstFrame = (c: StallClock): void => {
  c.tracked = true;
  c.since = 0;
};
/** Buffering began: true when it is a stall's clock starting (arm the stall mark's timer). */
export const stallClockOn = (c: StallClock, now: number): boolean => {
  if (!c.tracked) return false;
  if (!c.since) c.since = now;
  return true;
};
/** How long the buffering under way has lasted (0: none, or before the first frame). */
export const stallClockFor = (c: StallClock, now: number): number => (c.tracked && c.since ? now - c.since : 0);
/** Buffering ended: how long the stall lasted when it was one to mark (>= STALL_MARK_MS), else 0. */
export const stallClockOff = (c: StallClock, now: number): number => {
  const ms = c.tracked && c.since ? now - c.since : 0;
  c.since = 0;
  return ms >= STALL_MARK_MS ? ms : 0;
};

// ---- which episode is next, asked again (Player.tsx askNext) ----
/** The player asks the server again this long before the end (seconds), once:
 *  an episode that landed during the film is then the Up next card's. */
export const NEXT_REASK_BEFORE_END_S = 240;
/** Whether a fresh answer names a different next episode (or a different way to play it). */
export const nextAnswerChanged = (was: NextEp | null, now: NextEp | null): boolean => {
  if (!was || !now) return was !== now;
  if (was.kind !== now.kind || was.season !== now.season || was.episode !== now.episode) return true;
  return was.kind === 'library' && now.kind === 'library' ? was.id !== now.id : false;
};

/** PURE: what Back does in the player (the web's ui-back order): close a menu,
 *  dismiss Up next, hide the chrome (only once something plays — on a loading or
 *  error screen the first Back must leave), else leave ('leave' = the party check,
 *  then navigation pops). 'pass' when this player is not the screen on top: a player
 *  left under a second one ate every Back with its own chrome, so the top one could
 *  never be left (Mi TV, 2026-10-18). */
export type BackAction = 'pass' | 'closeMenu' | 'dismissUpNext' | 'hideChrome' | 'leave';
export const backAction = (s: {onTop: boolean; menuOpen: boolean; upNext: boolean; chrome: boolean; playing: boolean}): BackAction => {
  if (!s.onTop) return 'pass';
  if (s.menuOpen) return 'closeMenu';
  if (s.upNext) return 'dismissUpNext';
  if (s.chrome && s.playing) return 'hideChrome';
  return 'leave';
};
