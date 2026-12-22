// What each page of Wrapped says, how high its light stands and when its pieces come. Pure. The words are the
// website's (public/js/screens/wrapped.js); what a year has to say is ../wrappedRules.ts.
import {
  Award,
  awardsFor,
  Chapter,
  chaptersFor,
  clock,
  DAYS,
  fmtH,
  genreShares,
  hourLabel,
  hoursFelt,
  interventionFor,
  ladderFor,
  ordinal,
  primeDay,
  primeHour,
  rankFor,
  share,
  SkyLayout,
  skyLayout,
  stampsFor,
  viewerType,
  WrappedStats,
} from '../wrappedRules';
import {track} from '../../theme';

export type Page = {
  id: Chapter;
  // the show moves on after this long; 0: it stays
  ms: number;
  // when each next piece arrives, in ms (beat 0 is what the page opens with)
  beats: number[];
  // how high the light of the year stands: 1 is all of it
  light: number;
  small?: string;
  title?: string;
  lines: string[];
  // what is read out
  say: string;
};
export type Place = {rank: number; name: string; poster: string | null; hours: string};
export type Story = {
  pages: Page[];
  byHour: number[] | undefined;
  hours: {value: string; unit: string};
  climb: {rungs: number; mine: number} | null;
  top: Place[];
  genres: {name: string; fill: number; pct: string}[];
  week: {values: number[]; top: number | null};
  sky: SkyLayout;
  longest: {clock: string; hours: number} | null;
  stamps: {shown: number; card: string; free: string; foot: string} | null;
  awards: Award[];
  type: {name: string; stars: [number, number][]; lines: [number, number][]};
  numbers: {value: string; label: string}[];
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const count = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
export const many = (n: number, one: string, more = `${one}s`) => `${count(n)} ${n === 1 ? one : more}`;
/** "November 3", from a day or a moment. */
export const day = (when: string | number | null | undefined): string => {
  if (when == null || when === '') return '';
  const d = new Date(typeof when === 'string' && /^\d{4}-\d\d-\d\d$/.test(when) ? `${when}T12:00:00` : when);
  return isNaN(d.getTime()) ? '' : `${MONTHS[d.getMonth()]} ${d.getDate()}`;
};
/** The year a Wrapped is about: January still looks back. */
export const yearOf = (now: Date) => (now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear());

// the stamps come down one after the other
export const STAMP = {first: 900, step: 170};

export const storyOf = (w: WrappedStats, rawName: string | null | undefined, kids: boolean, year = yearOf(new Date()), wide = true): Story => {
  const name = String(rawName || '').trim();
  const to = name ? `, ${name}` : '';
  const total = w.totalSec || 0;
  const felt = hoursFelt(total);
  const place = rankFor(w, {kids});
  const card = stampsFor(w, {kids});
  const awards = awardsFor(w, {kids});
  const type = viewerType(w, {kids});
  const said = interventionFor(w, name || 'you', {kids});
  const top = (w.topTitles || []).map((t, i) => ({rank: i + 1, name: t.name, poster: t.poster || null, hours: fmtH(t.sec)}));
  const first = (w.topTitles || [])[0];
  const genres = genreShares(w).slice(0, 5);
  const most = primeDay(w);
  const hour = primeHour(w);
  const late = w.lateNightSessions || 0;
  const sit = w.longestSession;
  const sat = sit ? sit.watchedSec / 3600 : 0;
  const streak = w.bestStreak || 0;
  const since = day(w.since);
  const stamped = STAMP.first + (card ? card.shown : 0) * STAMP.step;

  const pageOf = (id: Chapter): Omit<Page, 'id' | 'say'> & {say?: string} => {
    switch (id) {
      case 'opening':
        return {
          ms: 7000, beats: [1300, 2500], light: 1,
          title: name ? `${name},\nthis is your ${year}` : `This is your ${year}`,
          lines: [
            `You pressed play ${many(w.plays || 0, 'time')} on ${many(w.activeDays || 0, 'night')}${since ? ` since ${since}` : ''}.`,
            'The light down there is yours. Every ray is an hour of your day, as high as you watched in it.',
          ],
        };
      case 'hours':
        return {ms: 8000, beats: [1700, 2500, 3400].slice(0, 1 + felt.lines.length), light: 0.7, lines: felt.lines.slice(0, 2), say: `${felt.value} ${felt.unit} watched. ${felt.lines.join(' ')}`};
      case 'rank':
        return {
          ms: 8800, beats: [1500, 2500, 3600].slice(0, 1 + place!.lines.length), light: 0.45,
          small: 'Who watched the most here',
          title: `${ordinal(place!.rank)} of ${place!.of}`,
          lines: place!.lines,
        };
      case 'top':
        return {
          ms: 8000, beats: [1300, 1900], light: 0.75,
          small: 'You watched this the most',
          title: first.name,
          lines: [`${fmtH(first.sec)}, ${Math.round(share(first.sec, total) * 100)}% of everything${first.show ? '. One episode at a time.' : '.'}`],
        };
      case 'podium':
        return {
          ms: 7800, beats: [300, 700, 1200, 2300], light: 0.5,
          title: 'Your top three',
          lines: top.length > 3 ? [`Then ${top.slice(3, 5).map(t => t.name).join(' and ')}.`] : [],
          say: `Your top three: ${top.slice(0, 3).map(t => t.name).join(', ')}.`,
        };
      case 'genres':
        return {
          ms: 7200, beats: [500], light: 0.45,
          title: `Mostly ${genres[0].name}`,
          lines: [`with a weakness for ${genres[1].name}`],
          say: `Your genres: ${genres.map(g => `${g.name} ${Math.round(g.share * 100)}%`).join(', ')}.`,
        };
      case 'night':
        return {
          ms: 8400, beats: [500, 2100], light: 1.1,
          small: 'Your hour',
          title: most == null ? hourLabel(hour || 0) : `${DAYS[most]}, ${hourLabel(hour || 0)}`,
          lines: [
            late
              ? kids
                ? `${many(late, 'late adventure')}. We won't tell.`
                : `${many(late, 'time')} you pressed play after midnight. We saw that.`
              : 'In bed before midnight. Allegedly.',
          ],
        };
      case 'streak':
        return {
          ms: 8800, beats: [800], light: 0.35,
          title: `${many(streak, 'night')} in a row`,
          lines: [`${day(w.streak!.from)} to ${day(w.streak!.to)}. Every star is a night you watched.`],
        };
      case 'longest':
        return {
          ms: 6800, beats: [1500, 1900, 3300], light: 0.6,
          small: 'Your longest sitting',
          lines: [
            sit!.title ? `“${sit!.title}”` : '',
            kids ? 'What a marathon!' : sat >= 3 ? 'Your couch would like a word.' : sat >= 1.5 ? 'Respectable. One popcorn refill long.' : 'Short and sweet, like a good trailer.',
          ],
          say: `Your longest sitting: ${clock(sit!.watchedSec)} hours${sit!.title ? ` of ${sit!.title}` : ''}.`,
        };
      case 'stamps':
        return {
          ms: 8200, beats: [STAMP.first, stamped + 100, stamped + 500], light: 0.4,
          small: 'If Aurora had a loyalty card',
          title: many(card!.nights, 'night'),
          lines: [card!.lines[card!.lines.length - 1]],
        };
      case 'awards':
        return {
          ms: 3800 + awards.length * 1500, beats: awards.map((_, i) => 900 + i * 1400), light: 0.35,
          title: kids ? `Gold stars for ${name || 'you'}` : 'Nobody asked for these awards',
          lines: [],
          say: awards.map(a => `${a.title}: ${a.line}`).join(' '),
        };
      case 'type':
        return {ms: 8800, beats: [300, 2000, 2700], light: 0.8, small: 'You are', title: type.name, lines: [type.verdict]};
      case 'roasts':
        return {ms: 3000 + said.length * 2500, beats: said.map((_, i) => 1200 + i * 2400), light: 0.35, title: kids ? `Look at you${to}` : `We need to talk${to}`, lines: said};
      default:
        return {ms: 0, beats: [], light: 0.7, title: 'That was your year', lines: [`You are ${type.name}.`]};
    }
  };

  return {
    pages: chaptersFor(w, {kids}).map(id => {
      const p = pageOf(id);
      return {...p, id, say: p.say || [p.small, p.title?.replace('\n', ' '), ...p.lines].filter(Boolean).join('. ').replace(/\.\. /g, '. ')};
    }),
    byHour: w.byHour,
    hours: {value: felt.value, unit: `${felt.unit} watched`},
    climb: place ? ladderFor(place.rank, place.of) : null,
    top: top.slice(0, 3),
    genres: genres.map(g => ({name: g.name, fill: genres[0].share > 0 ? g.share / genres[0].share : 0, pct: `${Math.round(g.share * 100)}%`})),
    week: {values: scaled(w.byWeekday, 7), top: most},
    sky: skyLayout(w, wide),
    longest: sit ? {clock: clock(sit.watchedSec), hours: sat} : null,
    stamps: card ? {shown: card.shown, card: `Card ${card.full + (card.shown === 10 ? 0 : 1)}`, free: kids ? '10' : 'Free*', foot: kids ? 'A star for every night.' : '*It is never free.'} : null,
    awards,
    type: {name: type.name, stars: type.stars, lines: type.lines},
    numbers: [
      {value: felt.value, label: felt.unit},
      {value: String(w.distinctTitles || 0), label: w.distinctTitles === 1 ? 'title' : 'titles'},
      {value: String(w.activeDays || 0), label: w.activeDays === 1 ? 'night' : 'nights'},
      ...(streak > 1 ? [{value: String(streak), label: 'in a row'}] : []),
    ],
  };
};

const scaled = (list: number[] | undefined, n: number): number[] => {
  const a = Array.from({length: n}, (_, i) => Math.max(0, Number((list || [])[i]) || 0));
  const top = Math.max(...a, 1);
  return a.map(v => v / top);
};

// ---------- the light ----------
// The light is the person's own day: noon at both ends, midnight in the middle, every hour as high as it was
// watched. (An old server sends no hours: a quiet evening then.)
const EVENING = [6, 3, 1, 0, 0, 0, 0, 0, 0, 1, 1, 1, 2, 2, 2, 2, 3, 4, 6, 8, 10, 10, 9, 8];
export type Ray = {at: number; tall: number; light: number; colour: string};
export const raysOf = (byHour: number[] | undefined, n = 64): Ray[] => {
  const hours = (byHour || []).some(Boolean) ? (byHour as number[]) : EVENING;
  const max = Math.max(...hours);
  const watched = (h: number) => Math.sqrt((hours[((h % 24) + 24) % 24] || 0) / max);
  return Array.from({length: n}, (_, i) => {
    const at = (i + 0.5) / n;
    const h = at * 24 + 11.5;
    const k = (1 - Math.cos((h - Math.floor(h)) * Math.PI)) / 2;
    const a = 0.1 + 0.9 * (watched(Math.floor(h)) * (1 - k) + watched(Math.floor(h) + 1) * k);
    // the folds of a curtain, broad ones and fine ones
    const fold = 0.5 + 0.5 * Math.sin(at * 58 + 2.4 * Math.sin(at * 17 + 1));
    const fine = 0.5 + 0.5 * Math.sin(at * 211 + 3 * Math.sin(at * 41));
    const ray = 0.6 * fold + 0.4 * fine;
    return {at, tall: (0.2 + 0.78 * a) * (0.7 + 0.3 * ray), light: (0.16 + 0.62 * a) * (0.3 + 0.7 * ray), colour: colourAt(at)};
  });
};

const hex = (c: string) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
/** The track's colour at a place, 0 to 1. */
export const colourAt = (p: number) => {
  const {colors, stops} = track;
  const i = Math.max(1, stops.findIndex(s => s >= p));
  const k = (p - stops[i - 1]) / (stops[i] - stops[i - 1]);
  const [a, b] = [hex(colors[i - 1]), hex(colors[i])];
  return `rgb(${a.map((v, c) => Math.round(v + (b[c] - v) * k)).join(',')})`;
};

/** The line between two stars, as a thin bar: its middle, how long it is and how far it is turned. */
export const lineBox = (a: {x: number; y: number}, b: {x: number; y: number}) => ({
  cx: (a.x + b.x) / 2,
  cy: (a.y + b.y) / 2,
  len: Math.hypot(b.x - a.x, b.y - a.y),
  deg: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI,
});
