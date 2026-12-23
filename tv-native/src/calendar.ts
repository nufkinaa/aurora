// The calendar, for the TV and the phone. The server makes the days and every word on them
// (src/media/calendar.js); here is what a month looks like, and which days are listed under it.
import {apiRequest} from './api';
import type {HeroItem} from './api';

type CalendarState = 'have' | 'partial' | 'saving' | 'waiting' | 'none';

export type CalendarEntry = {
  key: string;
  kind: 'episode' | 'premiere' | 'cinema' | 'home';
  type: 'show' | 'movie';
  imdbId: string;
  title: string;
  year: number | null;
  poster: string | null;
  backdrop?: string | null;
  day: string;
  at: number;
  /** "Season 2 premiere", "New episode", "8 new episodes", "In cinemas", "Out to stream or buy" */
  what: string;
  /** "S2 E5 · The Long Night", "S3 E1–E8 · 8 episodes" (films: null) */
  detail: string | null;
  season?: number;
  episode?: number;
  /** each one that came out that day */
  episodes?: {season: number; episode: number}[];
  /** "In My List · Following" */
  why: string;
  out: boolean;
  state: CalendarState;
  /** "On the server", "1 of 3 on the server", "Saving", "Waiting for approval" */
  badge: string | null;
  canSave: boolean;
  save: {imdbId: string; type: 'show' | 'movie'; season?: number; episode?: number} | null;
  /** on the server: the library item to play (an episode carries its showId) */
  play: {id: string; showId: string | null; season: number | null; episode: number | null} | null;
  /** what a press opens — the shared openItem's card shape */
  item: HeroItem;
};
export type CalendarDay = {day: string; label: string; date: string | null; items: CalendarEntry[]};
/** One day of the month grid: its heading ("Today" + "9 Nov", "Fri 28 Nov" + null) and its releases. */
type CalendarGridDay = {label: string; date: string | null; items: CalendarEntry[]};
export type CalendarMonth = {key: string; month: string; year: string; label: string; first: string; last: string; count: number; line: string | null};
/** The month grid (server 1.15.27+): every day of the months a person can page through. */
export type CalendarGrid = {
  v: number;
  from: string;
  to: string;
  /** the device's first day of the week: 0 Sunday … 6 Saturday */
  weekStart: number;
  /** in the device's order */
  weekdays: {short: string; narrow: string}[];
  months: CalendarMonth[];
  byDay: Record<string, CalendarGridDay>;
};
type CalendarNext = {key: string; day: string; title: string; what: string; kind: CalendarEntry['kind']; when: string};
export type Calendar = {
  tz: string;
  locale: string;
  today: string;
  upcoming: CalendarDay[];
  recent: CalendarDay[];
  counts: {upcoming: number; recent: number; titles: number};
  pending: number;
  empty: {noTitles: string; upcoming: string; recent: string; pending: string | null; month?: string; day?: string};
  /** an older server has neither: the list is all there is */
  grid?: CalendarGrid;
  next?: CalendarNext | null;
};
/** Play when the server has it (all of the day's episodes, or some). */
export const canPlay = (e: CalendarEntry) => !!e.play && (e.state === 'have' || e.state === 'partial');

/** The device's locale for the weekday and month names (the server formats them). */
export const deviceLocale = (): string => {
  try {
    const l = Intl.DateTimeFormat().resolvedOptions().locale;
    return typeof l === 'string' && l ? l : 'en-GB';
  } catch {
    return 'en-GB';
  }
};

/** The device's time zone (its days and its today on the month grid), or null. */
const deviceTimeZone = (): string | null => {
  try {
    const z = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof z === 'string' && z ? z : null;
  } catch {
    return null;
  }
};

/** Today, by the device's clock. */
export const dayHere = (now = new Date()) => [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');

/** The month's own words; every other word on it comes from the server. */
export const CAL_WORDS = {today: 'Today', prev: 'Previous month', next: 'Next month'} as const;

export type CalendarCell = {key: string; n: number; inMonth: boolean; past: boolean; today: boolean; items: CalendarEntry[]};

const DAY_MS = 86400000;
const keyMs = (key: string) => Date.parse(`${key}T00:00:00.000Z`);
export const addDays = (key: string, n: number) => new Date(keyMs(key) + n * DAY_MS).toISOString().slice(0, 10);
export const monthOf = (key: string) => key.slice(0, 7);
const weekday = (key: string) => new Date(keyMs(key)).getUTCDay(); // 0 Sunday

/** The weeks (rows of seven day keys) that show month `mk` — four to six, as many as it needs. */
export const monthWeeks = (mk: string, weekStart = 1): string[][] => {
  const first = `${mk}-01`;
  const lead = (weekday(first) - weekStart + 7) % 7;
  const start = addDays(first, -lead);
  const [y, m] = mk.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const rows = Math.ceil((lead + days) / 7);
  return Array.from({length: rows}, (_, w) => Array.from({length: 7}, (_, d) => addDays(start, w * 7 + d)));
};

export const cellOf = (grid: CalendarGrid | null | undefined, key: string, mk: string, today: string): CalendarCell => {
  const d = (grid && grid.byDay && grid.byDay[key]) || null;
  return {key, n: Number(key.slice(8, 10)), inMonth: monthOf(key) === mk, past: key < today, today: key === today, items: (d && d.items) || []};
};

export const monthKeys = (grid: CalendarGrid | null | undefined) => ((grid && grid.months) || []).map(m => m.key);
export const monthInfo = (grid: CalendarGrid | null | undefined, mk: string) => ((grid && grid.months) || []).find(m => m.key === mk) || null;

/** True when the answer has a month grid to draw (an older server's has not). */
export const hasGrid = (cal: Calendar | null): cal is Calendar & {grid: CalendarGrid} =>
  !!(cal && cal.grid && cal.grid.byDay && Array.isArray(cal.grid.months) && cal.grid.months.length);

/** The day to open on: today when it has something, else the next day that does, else today. */
export const firstPick = (cal: Calendar | null): string | null => {
  const grid = cal && cal.grid;
  const today = cal && cal.today;
  if (!grid || !today) return null;
  const days = grid.byDay || {};
  if (days[today] && days[today].items.length) return today;
  const months = monthKeys(grid);
  const last = months.length ? grid.months[months.length - 1].last || grid.to : grid.to;
  for (let d = addDays(today, 1); d <= last; d = addDays(d, 1)) if (days[d] && days[d].items.length) return d;
  return today;
};

/** The day to pick when the month changes to `to`: today in today's month, else the same day of the month. */
export const monthPick = (grid: CalendarGrid | null | undefined, pick: string, to: string, today: string) => {
  if (to === monthOf(today)) return today;
  const info = monthInfo(grid, to);
  const lastN = Number(((info && info.last) || `${to}-28`).slice(8, 10));
  return `${to}-${String(Math.min(Number(pick.slice(8, 10)), lastN)).padStart(2, '0')}`;
};

/** Another month opens on its first day that brings something; this one on today. */
export const monthOpens = (grid: CalendarGrid, pick: string, to: string, today: string) =>
  (to === monthOf(today) ? null : Object.keys(grid.byDay).filter(d => monthOf(d) === to && grid.byDay[d].items.length).sort()[0]) || monthPick(grid, pick, to, today);

/** The chosen day, and the days after it that bring something, until there are `AFTER` titles. */
const AFTER = 8;
export const fromDay = (grid: CalendarGrid, pick: string) => {
  const out = [{key: pick, items: grid.byDay[pick]?.items || []}];
  let left = AFTER - out[0].items.length;
  for (let d = addDays(pick, 1); left > 0 && grid.byDay[d]; d = addDays(d, 1)) {
    const {items} = grid.byDay[d];
    if (!items.length) continue;
    out.push({key: d, items});
    left -= items.length;
  }
  return out;
};
/** "Tomorrow, 23 Dec" */
export const dayName = (grid: CalendarGrid, key: string) => {
  const d = grid.byDay[key];
  return d ? [d.label, d.date].filter(Boolean).join(', ') : key;
};
/** Asked for, and not here yet. */
const WAITS: Record<string, string> = {saving: 'Getting ready', waiting: 'Asked for'};
export const waitsWord = (e: CalendarEntry): string | null => WAITS[e.state] || null;

/** What a day says to a screen reader: "Tomorrow, 10 Nov: Night Harbour, New episode". */
export const cellLabel = (cal: Calendar & {grid: CalendarGrid}, c: CalendarCell) => {
  const head = dayName(cal.grid, c.key);
  return c.items.length ? `${head}: ${c.items.map(e => `${e.title}, ${e.what}`).join('; ')}` : head;
};

// `month` false: the days without the month's grid (My List's "Coming up").
export const loadCalendar = (profileId: string, locale = deviceLocale(), tz = deviceTimeZone(), month = true) =>
  apiRequest<Calendar>(
    // (grid=1: the month's days and the next-up line — sent only when asked for)
    `/api/profiles/${encodeURIComponent(profileId)}/calendar?${month ? 'grid=1&' : ''}locale=${encodeURIComponent(locale)}${tz ? `&tz=${encodeURIComponent(tz)}` : ''}`,
  );

export const loadComingUp = (profileId: string) => loadCalendar(profileId, undefined, undefined, false);
