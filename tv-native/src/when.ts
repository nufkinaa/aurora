// When something happened, in plain words. Pure (the website's sinceWords, settings/lines.js).
const DAY = 86400000;
// (by hand: a formatter is made anew inside every toLocaleDateString, and a page of these has fifty)
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const sinceWords = (at: number, now = Date.now()): string => {
  if (!at) return '';
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(at)) / DAY);
  if (now - at < 5 * 60000) return 'just now';
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `on ${DAYS[new Date(at).getDay()]}`;
  if (days < 14) return 'last week';
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `in ${MONTHS[new Date(at).getMonth()]} ${new Date(at).getFullYear()}`;
};
/** The day an episode comes out. A plain date (midnight in Greenwich) is that day wherever it is read, as in
 *  the calendar: west of Greenwich its moment is still the evening before. (The website's airDay, js/ui.js.) */
export const airDay = (released: string): Date => {
  const d = new Date(released);
  return d.getTime() % DAY ? d : new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};
export const capital = (s: string) => s.replace(/^./, c => c.toUpperCase());
/** 6720 seconds: "1h 52m", as on the site. */
export const lengthWords = (seconds: number): string => {
  const m = Math.max(1, Math.round(seconds / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
};
let hourCycle: 'h23' | 'h12' | undefined;
/** The device's own clock counts to 24, or to 12. Not said: as its language does. */
export const setClock24 = (on?: boolean) => void (hourCycle = on === undefined ? undefined : on ? 'h23' : 'h12');
// One formatter, kept for as long as the clock reads the same way in the same zone.
let clock: {how: string; f: Intl.DateTimeFormat} | null = null;
const clockWords = (at: Date) => {
  const how = `${hourCycle} ${at.getTimezoneOffset()}`;
  if (clock?.how !== how) clock = {how, f: new Intl.DateTimeFormat([], {hour: 'numeric', minute: '2-digit', hourCycle})};
  return clock.f.format(at);
};
/** What a start now means for the evening: "ends 22:41". */
export const endsWords = (seconds: number, now = Date.now()): string =>
  `ends ${clockWords(new Date(now + seconds * 1000)).replace(/\u202f/g, ' ')}`;
