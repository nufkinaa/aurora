// The calendar's month: its weeks, the day it opens on, what is listed under it (src/calendar.ts).
const mockRequest = jest.fn();
jest.mock('../../src/api', () => ({apiRequest: (...a: unknown[]) => mockRequest(...a)}));

import {canPlay, cellLabel, cellOf, deviceLocale, firstPick, fromDay, hasGrid, loadCalendar, monthOpens, monthPick, monthWeeks} from '../../src/calendar';
import type {Calendar, CalendarEntry, CalendarGrid} from '../../src/calendar';

const entry = (key: string, day: string, over: Partial<CalendarEntry> = {}): CalendarEntry => ({
  key,
  kind: 'episode',
  type: 'show',
  imdbId: key.split(':')[0],
  title: `Show ${key}`,
  year: 2025,
  poster: null,
  day,
  at: Date.parse(`${day}T00:00:00Z`),
  what: 'New episode',
  detail: null,
  why: 'In My List',
  out: day <= '2026-11-09',
  state: 'none',
  badge: null,
  canSave: true,
  save: {imdbId: key.split(':')[0], type: 'show', season: 1, episode: 1},
  play: null,
  item: {id: `disc:${key}`} as never,
  ...over,
});
const cal = (items: CalendarEntry[]): Calendar & {grid: CalendarGrid} => {
  const byDay: Record<string, {label: string; date: string | null; items: CalendarEntry[]}> = {};
  for (let t = Date.parse('2026-09-25T00:00:00Z'); t <= Date.parse('2027-02-14T00:00:00Z'); t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10);
    byDay[d] = {label: d === '2026-11-09' ? 'Today' : d, date: d === '2026-11-09' ? '9 Nov' : null, items: []};
  }
  for (const e of items) byDay[e.day].items.push(e);
  const m = (key: string, last: string) => ({key, month: key, year: '2026', label: key, first: `${key}-01`, last, count: 0, line: null});
  return {
    tz: 'Asia/Jerusalem',
    locale: 'he-IL',
    today: '2026-11-09',
    upcoming: [],
    recent: [],
    counts: {upcoming: 0, recent: 0, titles: items.length},
    pending: 0,
    empty: {noTitles: 'none', upcoming: 'u', recent: 'r', pending: null, month: 'm', day: 'd'},
    grid: {v: 1, from: '2026-09-25', to: '2027-02-14', weekStart: 0, weekdays: [], months: [m('2026-10', '2026-10-31'), m('2026-11', '2026-11-30'), m('2026-12', '2026-12-31'), m('2027-01', '2027-01-31')], byDay},
  };
};

test('monthWeeks: as many weeks as the month needs, from the first day of the week', () => {
  // November 2026 starts on a Sunday: a Sunday-first week fits it in five, Monday-first needs six
  const sun = monthWeeks('2026-11', 0);
  expect(sun).toHaveLength(5);
  expect(sun[0][0]).toBe('2026-11-01');
  expect(sun[4][6]).toBe('2026-12-05');
  const mon = monthWeeks('2026-11', 1);
  expect(mon).toHaveLength(6);
  expect(mon[0][0]).toBe('2026-10-26');
  expect(mon[0][6]).toBe('2026-11-01'); // the 1st on the week's last day
  expect(mon[5][6]).toBe('2026-12-06');
  // February 2026: Sunday the 1st, 28 days — exactly four Sunday-first weeks
  expect(monthWeeks('2026-02', 0)).toHaveLength(4);
  // a Saturday-first week (Egypt): August 2026 starts on a Saturday
  expect(monthWeeks('2026-08', 6)[0][0]).toBe('2026-08-01');
  for (const w of monthWeeks('2026-08', 6)) expect(w).toHaveLength(7);
});

test('firstPick: today when it has something, else the next day that does, else today', () => {
  expect(firstPick(cal([entry('a:1:1', '2026-11-09'), entry('b:1:1', '2026-11-11')]))).toBe('2026-11-09');
  expect(firstPick(cal([entry('a:1:1', '2026-11-02'), entry('b:1:1', '2026-11-11')]))).toBe('2026-11-11');
  expect(firstPick(cal([entry('b:1:1', '2026-12-20')]))).toBe('2026-12-20'); // a later month
  expect(firstPick(cal([entry('a:1:1', '2026-11-02')]))).toBe('2026-11-09');
  expect(firstPick(null)).toBeNull();
});

test('monthPick: today in today’s month, else the same day of the month (the 31st: the month’s last)', () => {
  const g = cal([]).grid;
  expect(monthPick(g, '2026-10-31', '2026-11', '2026-11-09')).toBe('2026-11-09');
  expect(monthPick(g, '2026-12-31', '2026-10', '2026-11-09')).toBe('2026-10-31');
  expect(monthPick(g, '2027-01-31', '2026-12', '2026-11-09')).toBe('2026-12-31');
  expect(monthPick(g, '2026-10-31', '2026-12', '2026-11-09')).toBe('2026-12-31');
  expect(monthPick({...g, months: g.months.map(m => (m.key === '2026-12' ? {...m, last: '2026-12-30'} : m))}, '2026-10-31', '2026-12', '2026-11-09')).toBe('2026-12-30');
});

test('cellOf and cellLabel: what a day is and what it says to talk-back', () => {
  const c = cal([entry('a:1:1', '2026-11-09', {title: 'Night Harbour'}), entry('b:2:1', '2026-11-09', {title: 'Low Orbit', what: 'Season 2 premiere'})]);
  const today = cellOf(c.grid, '2026-11-09', '2026-11', c.today);
  expect([today.n, today.inMonth, today.past, today.today, today.items.length]).toEqual([9, true, false, true, 2]);
  expect(cellLabel(c, today)).toBe('Today, 9 Nov: Night Harbour, New episode; Low Orbit, Season 2 premiere');
  const other = cellOf(c.grid, '2026-10-31', '2026-11', c.today);
  expect([other.inMonth, other.past, other.items]).toEqual([false, true, []]);
  expect(cellLabel(c, other)).toBe('2026-10-31');
});

test('hasGrid: only an answer with months to draw', () => {
  expect(hasGrid(cal([]))).toBe(true);
  expect(hasGrid({...cal([]), grid: undefined})).toBe(false);
  expect(hasGrid({...cal([]), grid: {...cal([]).grid, months: []}})).toBe(false);
  expect(hasGrid(null)).toBe(false);
});

test('another month opens on its first day with something, this one on today', () => {
  const g = cal([entry('a:1:1', '2026-12-20'), entry('b:1:1', '2026-12-04'), entry('c:1:1', '2026-11-03')]).grid;
  expect(monthOpens(g, '2026-11-09', '2026-12', '2026-11-09')).toBe('2026-12-04');
  expect(monthOpens(g, '2026-12-04', '2026-11', '2026-11-09')).toBe('2026-11-09');
  expect(monthOpens(g, '2026-12-04', '2026-10', '2026-11-09')).toBe('2026-10-04');
});

test('under the month: the chosen day, also an empty one, and the days after it until eight titles', () => {
  const days = (g: CalendarGrid, d: string) => fromDay(g, d).map(x => [x.key, x.items.length]);
  const many = (d: string, n: number) => Array.from({length: n}, (_, i) => entry(`${d}${i}:1:1`, d));
  const g = cal([...many('2026-11-11', 5), ...many('2026-11-14', 6), ...many('2026-11-20', 1)]).grid;
  expect(days(g, '2026-11-09')).toEqual([['2026-11-09', 0], ['2026-11-11', 5], ['2026-11-14', 6]]);
  expect(days(g, '2026-11-20')).toEqual([['2026-11-20', 1]]);
});

test('Play: only when the server has some of it', () => {
  const play = {id: 'ep1', showId: 's1', season: 2, episode: 5};
  const is = (o: Partial<CalendarEntry>) => canPlay(entry('a', '2026-11-09', o));
  // (saving, waiting: two of the day are here and the third was asked for)
  expect([is({play, state: 'have'}), is({play, state: 'partial'}), is({play, state: 'saving'}), is({play, state: 'waiting'}), is({play: null, state: 'saving'})]).toEqual([true, true, true, true, false]);
});

test('deviceLocale: the device’s, or en-GB when Intl has none', () => {
  expect(typeof deviceLocale()).toBe('string');
  const spy = jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
    throw new Error('no Intl');
  });
  expect(deviceLocale()).toBe('en-GB');
  spy.mockImplementation(() => ({resolvedOptions: () => ({locale: ''})}) as never);
  expect(deviceLocale()).toBe('en-GB');
  spy.mockImplementation(() => ({resolvedOptions: () => ({locale: 'he-IL'})}) as never);
  expect(deviceLocale()).toBe('he-IL');
  spy.mockRestore();
});

test('it is asked for in the words and the zone of the device', async () => {
  mockRequest.mockResolvedValue(cal([]));
  await loadCalendar('p 1', 'en-US', 'Asia/Jerusalem');
  expect(mockRequest).toHaveBeenLastCalledWith('/api/profiles/p%201/calendar?grid=1&locale=en-US&tz=Asia%2FJerusalem');
  await loadCalendar('p 1', 'en-US', null, false);
  expect(mockRequest).toHaveBeenLastCalledWith('/api/profiles/p%201/calendar?locale=en-US');
});
