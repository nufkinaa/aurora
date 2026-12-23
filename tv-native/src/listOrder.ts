// What My List shows and in which order: a show with a new episode first, then the list, what is
// finished at the end; and the days of "Coming up". Pure (the website's js/screens/mylist.js).
import type {HeroItem, ProfileState} from './api';
import type {Calendar, CalendarEntry} from './calendar';

// (one collator for the whole app: Hermes builds a new one inside every localeCompare, seconds for a big list)
let collator: Intl.Collator | undefined;
export const byName = (a?: string | null, b?: string | null) => (collator ??= new Intl.Collator()).compare(a || '', b || '');
const byTitle = (a: HeroItem, b: HeroItem) => byName(a.title, b.title);

type Sort = {id: string; label: string; by?: (a: HeroItem, b: HeroItem) => number};
export const LIST_SORTS: Sort[] = [
  {id: 'added', label: 'Latest added'},
  {id: 'title', label: 'A to Z', by: byTitle},
  {id: 'new', label: 'Newest', by: (a, b) => (b.year || 0) - (a.year || 0) || byTitle(a, b)},
  {id: 'top', label: 'Top rated', by: (a, b) => (b.rating || 0) - (a.rating || 0) || byTitle(a, b)},
];
export const LIST_KINDS = [
  {id: 'movie', label: 'Only movies'},
  {id: 'show', label: 'Only shows'},
] as const;
/** A shorter list is seen at a glance. */
export const SORT_FROM = 12;
/** Is there anything to sort or filter with: a list seen at a glance needs neither, but what was chosen
 *  while it was longer has to come off again. */
export const sorts = (total: number, v: ListView) => total >= SORT_FROM || !!v.kind || v.sort !== 'added';

export type ListView = {sort: string; kind: 'movie' | 'show' | null};
export const saysOfList = (v: ListView) =>
  [v.sort !== 'added' && LIST_SORTS.find(s => s.id === v.sort)?.label, v.kind && LIST_KINDS.find(k => k.id === v.kind)?.label].filter(Boolean).join(', ');

type Episodes = {seasons?: {number?: number; episodes?: {id?: string; season?: number; episode?: number}[]}[]};

/** Watched to the end: a film, or every episode of a show that is here. */
export function finishedOf(s: ProfileState | null) {
  const progress = s?.progress || {};
  const byEpisode = s?.episodeProgress || {};
  const byTitleId = s?.streamProgress || {};
  return (i: HeroItem): boolean => {
    if (i.type !== 'show') return !!(progress[i.id]?.finished || (i.imdbId && (byTitleId[i.imdbId]?.finished || progress[`stream|${i.imdbId}`]?.finished)));
    let any = false;
    for (const season of (i as Episodes).seasons || [])
      for (const e of season.episodes || []) {
        any = true;
        if (!progress[e.id || '']?.finished && !byEpisode[`${i.imdbId}:${e.season ?? season.number}:${e.episode}`]?.finished) return false;
      }
    return any;
  };
}

export type Fresh = Map<string, {day: string; count: number}>;
/** The shows with episodes of the last two weeks that were not watched: how many, and the day the last came. */
export function freshShows(cal: Calendar | null, s: ProfileState | null): Fresh {
  const out: Fresh = new Map();
  if (!cal) return out;
  const seen = s?.episodeProgress || {};
  for (const d of [...cal.recent, ...cal.upcoming.filter(x => x.day <= cal.today)])
    for (const e of d.items) {
      if (e.type !== 'show' || !e.out) continue;
      const episodes = e.episodes || [{season: e.season, episode: e.episode}];
      const count = episodes.filter(x => !seen[`${e.imdbId}:${x.season}:${x.episode}`]?.finished).length;
      if (!count) continue;
      const was = out.get(e.imdbId) || {day: '', count: 0};
      out.set(e.imdbId, {day: d.day > was.day ? d.day : was.day, count: was.count + count});
    }
  return out;
}

export type MyTitles = {next: HeroItem[]; seen: HeroItem[]};
export function ordered(items: HeroItem[], view: ListView, fresh: Fresh, finished: (i: HeroItem) => boolean): MyTitles {
  const by = LIST_SORTS.find(s => s.id === view.sort)?.by;
  let list = view.kind ? items.filter(i => (i.type === 'show' ? 'show' : 'movie') === view.kind) : items;
  if (by) list = [...list].sort(by);
  const day = (i: HeroItem) => (i.type === 'show' && i.imdbId && fresh.get(i.imdbId)?.day) || '';
  const news = list.filter(day).sort((a, b) => (day(a) < day(b) ? 1 : day(a) > day(b) ? -1 : 0));
  const rest = list.filter(i => !day(i));
  return {next: [...news, ...rest.filter(i => !finished(i))], seen: rest.filter(finished)};
}

// ---- Coming up ----
const SOON = 16;
export type SoonDay = {day: string; label: string; items: CalendarEntry[]};
export function soonDays(cal: Calendar | null): SoonDay[] {
  let left = SOON;
  const out: SoonDay[] = [];
  for (const d of cal?.upcoming || []) {
    const items = d.items.slice(0, left);
    if (!items.length) break;
    left -= items.length;
    out.push({day: d.day, label: d.label, items});
  }
  return out;
}
/** What of it comes, in as few words as there are. */
export const soonWhat = (e: CalendarEntry) =>
  e.kind === 'episode' ? String(e.detail || e.what).split(' · ')[0] : e.kind === 'home' ? 'Out at home' : e.what;
