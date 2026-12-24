// A franchise's order: what the page of it, the title page and the end of a film make of the server's
// answer (src/media/franchises: what belongs to it, the order, what is next, every sentence). Pure.
// At the end of a film the next one is offered; it starts by itself only when it is here and the person wants that.
import type {FranchiseEntry, FranchiseNext, HeroItem} from './api';
import {countdownFor, creditsFound, upNextWindow} from './playerRules';

/** The words — the website's, exactly. */
export const FR_WORDS = {
  optional: 'Optional',
  watched: 'Watched',
  started: 'Started',
  open: 'Open',
  save: 'Save & watch',
  choose: 'Choose episode',
  playNow: 'Play now',
  dismiss: 'Dismiss',
} as const;

const IMDB = /^tt\d{4,12}$/;
/** Whether an id is one the franchise routes take (anything else is not asked). */
export const isImdbId = (id: string | null | undefined): id is string => !!id && IMDB.test(id);

// ---- the franchise page ----
/** "Watched" / "Started" / nothing. */
export const entryStateWord = (e: Pick<FranchiseEntry, 'state'>): string | null =>
  e.state === 'watched' ? FR_WORDS.watched : e.state === 'started' ? FR_WORDS.started : null;

/** The entry's number ("12"), none for an optional one. */
export const entryNumber = (e: Pick<FranchiseEntry, 'position'>): string | null =>
  e.position != null && e.position > 0 ? String(e.position) : null;

/** The entry's picture: the household's own cover when the title is here, else the catalogue's poster. */
export const entryArt = (e: Pick<FranchiseEntry, 'cover' | 'poster'>): string | null => e.cover || e.poster || null;

/** The entry as a card the title page opens: the library's copy when the
 *  server holds it (Detail reads /api/item), else the catalogue title. */
export const entryItem = (e: FranchiseEntry): HeroItem => {
  const art = entryArt(e);
  if (e.onServer) {
    return {id: e.onServer.id, type: e.onServer.type, title: e.title, year: e.year ?? undefined, imdbId: e.imdbId, cover: art, poster: e.poster || null};
  }
  return {id: '', type: e.type, title: e.title, year: e.year ?? undefined, imdbId: e.imdbId, source: 'stream', cover: art, poster: e.poster || null};
};

/** The one to see next: the one that was begun, else the first main entry not watched, else the first entry. */
export const firstFocusIndex = (entries: Pick<FranchiseEntry, 'state' | 'optional'>[]): number => {
  const begun = entries.findIndex(e => e.state === 'started');
  const i = begun >= 0 ? begun : entries.findIndex(e => !e.optional && e.state !== 'watched');
  return i >= 0 ? i : 0;
};

/** The order chips: only when there is a choice. */
export const showOrderSwitch = (orders: {id: string}[] | null | undefined) => (orders || []).length > 1;

// ---- the end of a film ----
/** The end card's line: "Thor · 3 of 34". */
export const nextLine = (n: Pick<FranchiseNext, 'position' | 'total'> & {entry: Pick<FranchiseEntry, 'title'>}) =>
  `${n.entry.title} · ${n.position} of ${n.total}`;

/** The server's answer, read: a usable next or null. */
export const readFranchiseNext = (answer: unknown): FranchiseNext | null => {
  const n = answer && typeof answer === 'object' ? (answer as {next?: unknown}).next : null;
  if (!n || typeof n !== 'object') return null;
  const x = n as FranchiseNext;
  if (!x.entry || typeof x.entry !== 'object' || !x.entry.title || typeof x.kicker !== 'string') return null;
  if (!Number.isFinite(Number(x.position)) || !Number.isFinite(Number(x.total))) return null;
  return x;
};

export type FranchiseEndPlan = {
  kicker: string;
  line: string;
  /** play: Play now (the copy on the server); save: Save & watch (its title
   *  page); open / choose: a show — its title page */
  primary: 'play' | 'save' | 'open' | 'choose';
  primaryLabel: string;
  /** seconds to count down from; null = nothing starts by itself */
  countdown: number | null;
};
/** What the end card is. */
export const planFranchiseEnd = (o: {
  next: FranchiseNext;
  autoplayPref: boolean;
  guest: boolean;
  asleep: boolean;
}): FranchiseEndPlan => {
  const e = o.next.entry;
  const film = e.type !== 'show';
  const base = {kicker: o.next.kicker, line: nextLine(o.next)};
  if (!film) {
    return e.onServer
      ? {...base, primary: 'open', primaryLabel: FR_WORDS.open, countdown: null}
      : {...base, primary: 'choose', primaryLabel: FR_WORDS.choose, countdown: null};
  }
  if (!e.onServer) return {...base, primary: 'save', primaryLabel: FR_WORDS.save, countdown: null};
  return {...base, primary: 'play', primaryLabel: FR_WORDS.playNow, countdown: o.autoplayPref && !o.guest && !o.asleep ? countdownFor(false) : null};
};

/** The window the card lives in — Up next's (playerRules.ts upNextState): the
 *  detected credits, else a runtime-scaled window before the end. */
export const endWindow = (duration: number, creditsStart: number | null) =>
  creditsFound(duration, creditsStart) ? duration - creditsStart : upNextWindow(duration);
/** Ask the server this long before the window opens (s), so the card is ready on time. */
const ASK_AHEAD_S = 60;
/** 'ask' (once: fetch the next), 'show', 'retract' (seeked back out of it by
 *  more than 15 s: the card goes, armed again) or 'hold'. */
export const franchiseEndStep = (o: {content: number; duration: number; creditsStart: number | null; asked: boolean; shown: boolean; paused: boolean}): 'ask' | 'show' | 'retract' | 'hold' => {
  if (!o.duration || !(o.content > 0)) return 'hold';
  const win = endWindow(o.duration, o.creditsStart);
  const remaining = o.duration - o.content;
  if (o.shown) return remaining > win + 15 ? 'retract' : 'hold';
  if (!o.asked) return remaining <= win + ASK_AHEAD_S ? 'ask' : 'hold';
  return remaining <= win && !o.paused ? 'show' : 'hold';
};
