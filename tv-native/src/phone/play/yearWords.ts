// A year in plain words: what stands on its page of numbers, and what is written on the picture to share.
// Pure. The words are the website's (public/js/screens/wrapped.js, wrappedcard.js); the numbers are
// ../../play/wrappedRules.ts.
import {Award, awardsFor, DAYS, fmtH, hourLabel, hoursFelt, interventionFor, ordinal, primeDay, primeHour, rankFor, share, viewerType, WrappedStats} from '../../play/wrappedRules';
import {count, day, many} from '../../play/wrapped/story';

export type Fact = {label: string; note?: string | null; value?: string; poster?: string | null};
export type Part = {id: 'time' | 'most' | 'genres' | 'when' | 'you' | 'awards' | 'said'; title: string; facts?: Fact[]; awards?: Award[]; said?: string[]};
export type Year = {w: WrappedStats; name: string; kids: boolean};

const ON: Record<string, string> = {Mobile: 'On a phone', TV: 'On a TV', Desktop: 'On a computer', Tablet: 'On a tablet', '?': 'Somewhere else'};
const facts = (list: (Fact | false | null | undefined)[]) => list.filter((f): f is Fact => !!f);

/** The page of numbers, part by part; a part with nothing in it is left out. */
export const partsOf = ({w, name, kids}: Year): Part[] => {
  const place = rankFor(w, {kids});
  const type = viewerType(w, {kids});
  const on = primeDay(w);
  const hour = primeHour(w);
  const late = w.lateNightSessions || 0;
  const devices = w.byDevice || [];
  const all = devices.reduce((n, d) => n + d.sec, 0);
  const parts: Part[] = [
    {
      id: 'time',
      title: 'Time',
      facts: facts([
        {label: 'Watched', value: fmtH(w.totalSec || 0), note: hoursFelt(w.totalSec || 0).lines[0]},
        {label: 'Sittings', value: count(w.plays || 0)},
        {label: 'Nights', value: String(w.activeDays || 0)},
        (w.bestStreak || 0) > 1 && {label: 'Longest streak', value: many(w.bestStreak!, 'night'), note: w.streak ? `${day(w.streak.from)} to ${day(w.streak.to)}` : null},
        w.longestSession && {label: 'Longest sitting', value: fmtH(w.longestSession.watchedSec), note: w.longestSession.title},
        w.biggestDay && {label: 'Biggest day', value: fmtH(w.biggestDay.sec), note: day(w.biggestDay.day)},
        place && {label: 'On this Aurora', value: `${ordinal(place.rank)} of ${place.of}`, note: 'By hours watched'},
      ]),
    },
    {id: 'most', title: 'Watched the most', facts: (w.topTitles || []).slice(0, 5).map(t => ({label: t.name, value: fmtH(t.sec), poster: t.poster || null}))},
    {id: 'genres', title: 'Genres', facts: (w.topGenres || []).map(g => ({label: g.name}))},
    {
      id: 'when',
      title: 'When',
      facts: facts([
        on != null && {label: 'Most on', value: `${DAYS[on]}s`},
        hour != null && {label: 'Most around', value: hourLabel(hour)},
        late > 0 && {label: 'Started after midnight', value: many(late, 'time')},
        ...devices.map(d => ({label: ON[d.name] || d.name, value: `${Math.round(share(d.sec, all) * 100)}%`})),
      ]),
    },
    {id: 'you', title: 'You are', facts: [{label: type.name, note: type.verdict}]},
    {id: 'awards', title: kids ? 'Gold stars' : 'Awards', awards: awardsFor(w, {kids})},
    {id: 'said', title: kids ? 'Well done' : 'And we need to talk', said: interventionFor(w, name || 'you', {kids})},
  ];
  return parts.filter(p => (p.facts || p.awards || p.said || []).length > 0);
};

export type CardWords = {
  who: string;
  value: string;
  unit: string;
  type: string;
  verdict: string;
  top: {name: string; poster: string | null; line: string} | null;
  // what is read out, and what goes along when it is shared
  say: string;
  share: string;
};
/** What the picture says: this person's own name and numbers, and nobody else's. */
export const cardOf = ({w, name, kids}: Year, year: number): CardWords => {
  const felt = hoursFelt(w.totalSec || 0);
  const type = viewerType(w, {kids});
  const place = rankFor(w, {kids});
  const top = (w.topTitles || [])[0];
  const watched = `${fmtH(w.totalSec || 0)} watched`;
  const who = name ? `${name}’s ${year}` : `My ${year}`;
  return {
    who,
    value: felt.value,
    unit: `${felt.unit} watched`,
    type: type.name,
    verdict: type.verdict,
    top: top ? {name: top.name, poster: top.poster || null, line: fmtH(top.sec) + (place?.flattering ? ` · ${ordinal(place.rank)} of ${place.of} on this Aurora` : '')} : null,
    say: `${who}: ${watched}, ${type.name}`,
    share: `My ${year}: ${watched}. I'm ${type.name}.`,
  };
};
