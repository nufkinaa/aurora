// "Fill up for a trip": what a person would most likely want with them, and as much of it as there is time
// and room for. The website's js/offlinePack.js. Pure.
import type {HeroItem, Item, Progress} from '../../api';
import {bytesAt, usualTakes} from './chooseRules';

export const LENGTHS = [
  {label: '2 hours', minutes: 120},
  {label: '5 hours', minutes: 300},
  {label: 'A week', minutes: 14 * 60},
];
/** Left free on the phone. */
export const SPARE = 1e9;
/** Shows whose episodes are asked for, at most. */
export const SHOWS = 6;
// one whose length nobody measured
const FILM_SECS = 110 * 60;
const EP_SECS = 45 * 60;
const STARTED = 10; // (seconds in: it is being watched)
const PER_SHOW = 12;
const FROM_LIST = 2;
const FRESH = 6;
const MOST = 40;

/** `name`: what it is called among the others; `secs`: what is left of it to watch */
export type TripRow = Pick<Item, 'id' | 'title' | 'showId' | 'showTitle' | 'season' | 'episode' | 'cover' | 'duration' | 'sizeBytes' | 'originalLanguage'> & {name: string; secs: number; full: number};
type Told = Record<string, Progress>;

const measure = (id: string, length: number, told: Told) => {
  const p = told[id];
  return {full: length, secs: Math.max(60, length - (p && !p.finished && p.position > STARTED ? p.position : 0))};
};
const filmRow = (m: Item, told: Told): TripRow => ({...m, name: m.title, ...measure(m.id, m.duration || FILM_SECS, told)});
/** What is still to watch of a show, from where the person is. */
function ahead(show: Item, told: Told): TripRow[] {
  const all = (show.seasons || []).flatMap(s => s.episodes.map(e => ({...e, season: e.season ?? s.number}))).sort((a, b) => a.season - b.season || a.episode - b.episode);
  let from = 0;
  let at = 0;
  all.forEach((e, i) => {
    const p = told[e.id];
    if (p && (p.updatedAt || 1) >= at) [from, at] = [i, p.updatedAt || 1];
  });
  const left = (list: typeof all) => list.filter(e => !told[e.id]?.finished);
  const next = left(all.slice(from));
  return (next.length ? next : left(all)).map(e => ({
    id: e.id,
    title: e.title || show.title,
    showId: show.id,
    showTitle: show.title,
    season: e.season,
    episode: e.episode,
    cover: show.cover,
    duration: e.duration,
    sizeBytes: e.sizeBytes,
    originalLanguage: show.originalLanguage,
    name: show.title,
    ...measure(e.id, e.duration || EP_SECS, told),
  }));
}

type Known = {
  movies: Item[];
  progress: Told;
  /** the shows they are in the middle of, with their episodes, and when they watched one last */
  going: {show: Item; at: number}[];
  /** My List, in its order: what the server has of it, a show with its episodes */
  list: Item[];
  /** here, or on its way */
  have: (id: string) => boolean;
};
/** What they are in the middle of (one of each first, then round again), My List, then new films. */
export function wanted({movies, progress, going, list, have}: Known): TripRow[] {
  const out = new Map<string, TripRow>();
  const take = (r?: TripRow) => !!r && !out.has(r.id) && !have(r.id) && !!out.set(r.id, r);
  const started = movies.filter(m => !progress[m.id]?.finished && (progress[m.id]?.position || 0) > STARTED);
  const lanes = [...started.map(m => ({at: progress[m.id].updatedAt || 0, rows: [filmRow(m, progress)], in: 0})), ...going.map(g => ({at: g.at, rows: ahead(g.show, progress), in: 0}))].sort((a, b) => b.at - a.at);
  for (let round = 0; round < PER_SHOW + 4; round++) for (const l of lanes) if (l.in < PER_SHOW && take(l.rows[round])) l.in++;
  const middle = new Set(going.map(g => g.show.id));
  for (const t of list) {
    if (t.type !== 'show') {
      if (!progress[t.id]?.finished) take(filmRow(t, progress));
    } else if (!middle.has(t.id)) {
      let n = 0;
      for (const r of ahead(t, progress)) if (n < FROM_LIST && take(r)) n++;
    }
  }
  const fresh = movies.filter(m => !progress[m.id]).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  for (const m of fresh.slice(0, FRESH)) take(filmRow(m, progress));
  return [...out.values()].slice(0, MOST);
}

/** As many of them, from the top, as fill the time and fit. (The last one may run a little over.) */
export function plan(rows: TripRow[], minutes: number, room: number, quality: string): {rows: TripRow[]; bytes: number} {
  const out: TripRow[] = [];
  const takes = usualTakes(quality);
  let left = minutes * 60;
  let bytes = 0;
  for (const r of rows) {
    if (left <= 0) break;
    const b = bytesAt({sizeBytes: r.sizeBytes, duration: r.full}, takes);
    if (bytes + b > room) continue; // (a smaller one further down may still fit)
    out.push(r);
    bytes += b;
    left -= r.secs;
  }
  return {rows: out, bytes};
}
/** The lengths worth offering: a longer one that brings nothing more is not. */
export function offers(rows: TripRow[], room: number, quality: string) {
  let last = 0;
  return LENGTHS.flatMap(l => {
    const p = plan(rows, l.minutes, room, quality);
    if (p.rows.length <= last) return [];
    last = p.rows.length;
    return [{...l, ...p}];
  });
}
/** "Silo, Arrival and 3 more" */
export const names = (rows: Pick<TripRow, 'name'>[]) => {
  const all = [...new Set(rows.map(r => r.name))];
  if (all.length > 3) return `${all.slice(0, 2).join(', ')} and ${all.length - 2} more`;
  return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}` : all[0] || '';
};

/** Which shows a person is in the middle of cannot be told from what they watched (an episode does not say
 *  whose it is): the ids to ask about, the newest first. */
export const unknownIds = (progress: Told, known: Set<string>) =>
  Object.entries(progress)
    .filter(([id]) => /^[0-9a-f]{6,}$/i.test(id) && !known.has(id))
    .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
    .slice(0, 12)
    .map(([id]) => id);
/** What the server has of My List. */
export const heldOf = (list: HeroItem[], library: Item[]): Item[] => {
  const by = new Map(library.flatMap(i => [[i.id, i] as const, ...(i.imdbId ? [[i.imdbId, i] as const] : [])]));
  return list.flatMap(w => by.get(w.id) || (w.imdbId && by.get(w.imdbId)) || []);
};
