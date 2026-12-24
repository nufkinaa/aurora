// One title, put together: what is here, what the catalogue knows, and how far this person is.
// Pure (the website's js/title/data.js).
import type {Copy, DiscoverMeta, Episode, HeroItem, Item, MarkEntry, Progress, ProfileState} from '../api';
import {fmtAirDate, resBadge, resolveAirStates} from '../detailLogic';
import {plainText} from '../leadWords';
import {lengthWords} from '../when';
import {runtimeToSeconds} from '../playBest';

export type Ep = {
  season: number;
  episode: number;
  name: string | null;
  story: string | null;
  released: string | null;
  still: string | null;
  /** Every file of it that is here, and the one Play uses: the chosen one, else the first (the best). */
  files: Episode[];
  local: Episode | null;
};
export type SeasonOf = {number: number; episodes: Ep[]};
export type Title = {
  lib: Item | null;
  imdbId: string | null;
  isShow: boolean;
  name: string;
  story: string;
  score: number | null;
  genres: string[];
  year: number | null;
  /** Of a film, in seconds. */
  length: number;
  /** As the catalogue says it, for a file nobody measured. */
  runtime: string | number | null;
  poster: string | null;
  backdrop: string | null;
  trailers: string[];
  seasons: SeasonOf[];
};
export type At = {season: number; episode: number};

const named = (s?: string | null) => (s && !/^(TB[AD]|TBC|episode \d+)$/i.test(s.trim()) ? plainText(s) : null);

function mergeSeasons(lib: Item | null, meta: DiscoverMeta | null): SeasonOf[] {
  const out = new Map<number, Map<number, Ep>>();
  const at = (season: number, episode: number) => {
    const eps = out.get(season) || new Map<number, Ep>();
    out.set(season, eps);
    if (!eps.has(episode)) eps.set(episode, {season, episode, name: null, story: null, released: null, still: null, files: [], local: null});
    return eps.get(episode)!;
  };
  for (const s of meta?.seasons || []) {
    for (const e of s.episodes || []) {
      Object.assign(at(+s.number, +e.episode), {name: named(e.title), story: e.overview ? plainText(e.overview) : null, released: e.released || null, still: e.thumbnail || null});
    }
  }
  for (const s of lib?.seasons || []) {
    for (const e of s.episodes || []) {
      const ep = at(+s.number, +e.episode);
      ep.files.push(e);
      ep.name = ep.name || named(e.title);
    }
  }
  const chosen = new Set(lib?.chosenVersions || []);
  for (const eps of out.values()) for (const ep of eps.values()) ep.local = ep.files.find(f => chosen.has(f.id)) || ep.files[0] || null;
  // (the specials come last)
  return [...out]
    .filter(([n]) => Number.isFinite(n))
    .sort((a, b) => (a[0] || 1e9) - (b[0] || 1e9))
    .map(([number, eps]) => ({number, episodes: [...eps.values()].sort((a, b) => a.episode - b.episode)}));
}

/** `card`: what it was opened with, which says enough for the first frame. */
export function buildTitle(card: HeroItem, lib: Item | null, meta: DiscoverMeta | null, imdbId: string | null): Title {
  const isShow = (lib || meta || card).type === 'show';
  const seasons = isShow ? mergeSeasons(lib, meta) : [];
  // A show's year is the year it began, whatever the files' folder says.
  const first = seasons.flatMap(s => (s.number ? s.episodes : [])).find(e => Number.isFinite(Date.parse(e.released || '')));
  const own = lib?.year || meta?.year || card.year || null;
  return {
    lib,
    imdbId,
    isShow,
    name: plainText(lib?.title || meta?.title || card.title),
    story: plainText(meta?.synopsis || lib?.synopsis || card.synopsis),
    score: lib?.rating || meta?.rating || card.rating || null,
    genres: [meta?.genres, lib?.genres, card.genres].find(g => g && g.length) || [],
    year: first ? new Date(first.released!).getUTCFullYear() : (isShow && meta?.year) || own,
    length: isShow ? 0 : lib?.duration || runtimeToSeconds(meta?.runtime) || 0,
    runtime: meta?.runtime ?? null,
    poster: meta?.poster || lib?.cover || card.cover || card.poster || null,
    backdrop: meta?.backdrop || lib?.backdrop || card.backdrop || null,
    trailers: meta?.trailers || [],
    seasons,
  };
}

/** The title as a card, for My List, a recommendation and the picture. */
export const asCard = (t: Title): HeroItem => ({
  ...(t.lib ? {id: t.lib.id} : {id: t.imdbId || '', source: 'stream' as const}),
  imdbId: t.imdbId || undefined,
  type: t.isShow ? 'show' : 'movie',
  title: t.name,
  year: t.year || undefined,
  cover: t.poster,
  backdrop: t.backdrop,
  genres: t.genres,
  rating: t.score,
});

export const episodesOf = (t: Title): Ep[] => t.seasons.flatMap(s => s.episodes);
export const findEp = (t: Title, at: At | null | undefined): Ep | null =>
  (at && episodesOf(t).find(e => e.season === at.season && e.episode === at.episode)) || null;
const airOf = (s: SeasonOf) => resolveAirStates(s.episodes.map(e => ({episode: e.episode, released: e.released, local: !!e.local})));
export const airedOf = (s: SeasonOf): Ep[] => {
  const air = airOf(s);
  return s.episodes.filter((_, i) => air[i] === 'aired');
};
/** Every episode up to this one (the specials are no part of the way there). */
export const upTo = (t: Title, ep: Ep): Ep[] =>
  t.seasons.filter(s => s.number > 0 && s.number <= ep.season).flatMap(s => airedOf(s).filter(e => s.number < ep.season || e.episode <= ep.episode));
/** The file Play uses for a film, or for an episode. */
export const fileOf = (t: Title, ep: Ep | null): {id: string; duration?: number} | null => (t.isShow ? ep && ep.local : t.lib);

// ---- how far this person is ------------------------------------------------------------------------------
export const watchId = (t: Title, ep: Ep | null): string =>
  ep ? (ep.local ? ep.local.id : `stream|${t.imdbId}|${ep.season}|${ep.episode}`) : t.lib ? t.lib.id : `stream|${t.imdbId}`;

export function progressOf(t: Title, s: ProfileState | null, ep: Ep | null): Progress | null {
  const own = s?.progress?.[watchId(t, ep)];
  const other = t.imdbId ? (ep ? s?.episodeProgress?.[`${t.imdbId}:${ep.season}:${ep.episode}`] : s?.streamProgress?.[t.imdbId]) : undefined;
  if (!own || !other) return own || other || null;
  return (other.updatedAt || 0) > (own.updatedAt || 0) ? other : own;
}
const isBegun = (p?: Progress | null) => !!p && !p.finished && p.position > 10 && p.duration > 0;
export const isWatched = (t: Title, s: ProfileState | null, ep: Ep | null) => !!progressOf(t, s, ep)?.finished;

export type Place = {
  ep: Ep | null;
  /** Nothing left to see: Play starts it again. */
  done: boolean;
  resume: boolean;
  /** How far through what Play opens, 0 to 1. */
  share: number;
  minutes: number;
  begun: boolean;
};
// seen this long before the one just finished: it was another round
const AGAIN_MS = 14 * 86400e3;
/** Opened for a moment is not watching it (the server's src/media/continuerow.js has the same two rules). */
const peeked = (p: Progress) => !p.finished && p.position < Math.min(120, p.duration > 0 ? p.duration / 4 : 120);

/** What Play means here: the film, or the episode this person is at (`want`: the one the card named). */
export function placeIn(t: Title, s: ProfileState | null, want: At | null = null): Place {
  let ep: Ep | null = null;
  let done = false;
  if (t.isShow) {
    ep = findEp(t, want);
    if (!ep) {
      const all = t.seasons.filter(x => x.number > 0).flatMap(airedOf);
      const when = (p: Progress | null) => p?.updatedAt || 0;
      // The one touched last; of those ticked in one go, the furthest.
      const seen = all.flatMap(e => {
        const p = progressOf(t, s, e);
        return p && (p.finished || p.position > 10) ? [{e, p}] : [];
      });
      const watched = seen.filter(x => !peeked(x.p));
      let last: {e: Ep; p: Progress} | null = null;
      for (const x of watched.length ? watched : seen) if (when(x.p) >= (last ? when(last.p) - 2000 : 0)) last = x;
      if (!last) ep = all[0] || null;
      else if (!last.p.finished) ep = last.e;
      else {
        const {e: from, p: at} = last;
        ep =
          all.slice(all.indexOf(from) + 1).find(e => {
            const p = progressOf(t, s, e);
            return !p?.finished || (!p.marked && when(p) > 0 && when(at) - when(p) > AGAIN_MS);
          }) || null;
      }
      if (!ep && all.length) {
        ep = all.find(e => !isWatched(t, s, e)) || null;
        done = !ep;
        ep = ep || all[0];
      }
      ep = ep || episodesOf(t)[0] || null;
    }
  } else done = isWatched(t, s, null);
  const p = done || (t.isShow && !ep) ? null : progressOf(t, s, ep);
  const resume = isBegun(p);
  return {
    ep,
    done,
    resume,
    share: done ? 1 : resume ? Math.min(1, p!.position / p!.duration) : 0,
    minutes: resume ? Math.max(1, Math.round((p!.duration - p!.position) / 60)) : 0,
    begun: resume || done || (t.isShow && episodesOf(t).some(e => !!progressOf(t, s, e))),
  };
}

/** What the server is told when it is marked by hand. */
export const markOf = (t: Title, ep: Ep | null, watched: boolean): MarkEntry => ({
  itemId: watchId(t, ep),
  watched,
  duration: fileOf(t, ep)?.duration || 1,
  item: fileOf(t, ep) ? undefined : ep ? {imdbId: t.imdbId, season: ep.season, episode: ep.episode, title: t.name} : {imdbId: t.imdbId, title: t.name, type: 'movie'},
});

// ---- the words ------------------------------------------------------------------------------------------------
/** "5. Memory"; one without a name is only "Episode 5" */
export const epName = (ep: Ep) => (ep.name ? `${ep.episode}. ${ep.name}` : `Episode ${ep.episode}`);
export const epCode = (at: At) => `S${at.season} E${at.episode}`;
export const LIKED: {stars: number; label: string; said: string}[] = [
  {stars: 5, label: 'Loved it', said: 'You loved it'},
  {stars: 4, label: 'It was good', said: 'It was good'},
  {stars: 1, label: 'Not for me', said: 'Not for you'},
];
// (stars were given one by one before: any number of them reads as one of the three)
export const likedOf = (stars = 0) => (stars >= 5 ? LIKED[0] : stars >= 3 ? LIKED[1] : stars > 0 ? LIKED[2] : null);

/** The one button, until the page knows: the card it came from may say that it was begun. */
export const firstWord = (card: HeroItem) => (isBegun(card.progress) ? 'Resume' : 'Play');
/** The one button. `left`: with the time still to go (a phone says that among the facts). */
export const playWord = (t: Title, place: Place, asked: boolean, left = true): string => {
  if (place.done) return 'Watch again';
  const which = place.ep && (place.begun || asked) ? ` ${epCode(place.ep)}` : '';
  return place.resume ? `Resume${which}${left ? `, ${lengthWords(place.minutes * 60)} left` : ''}` : `Play${which}`;
};
export const factsOf = (t: Title): string[] => {
  const seasons = t.seasons.filter(s => s.number > 0).length;
  const long = t.isShow ? (seasons ? `${seasons} season${seasons === 1 ? '' : 's'}` : null) : t.length ? lengthWords(t.length) : null;
  return [t.year ? String(t.year) : null, long, ...t.genres.slice(0, 2)].filter(Boolean) as string[];
};

export type EpCard = {
  ep: Ep;
  title: string;
  sub: string;
  share: number | null;
  seen: boolean;
  /** Not out yet. */
  waits: boolean;
  /** Out, and not here while others are. */
  away: boolean;
  /** On its way. */
  coming: boolean;
  /** Its file is on the server. */
  here: boolean;
  /** This person is at this one: half-way through it, or it is the next they have not begun. */
  mine: "You're here" | 'Up next' | null;
};
/** The cards of a season. `coming`: a download on its way; `canGet`: what is not here can be fetched. */
export function epCards(t: Title, s: ProfileState | null, season: SeasonOf, coming: (ep: Ep) => {words: string; share: number} | null, canGet: boolean): EpCard[] {
  const air = airOf(season);
  const some = season.episodes.some(e => !!e.local);
  const place = placeIn(t, s);
  return season.episodes.map((ep, i) => {
    const p = progressOf(t, s, ep);
    const going = !!p && !p.finished && p.position > 10 && p.duration > 0;
    const job = coming(ep);
    const waits = !job && air[i] !== 'aired';
    const away = !job && !waits && !ep.local && (some || !canGet);
    const sub =
      job?.words ||
      (air[i] === 'upcoming' ? fmtAirDate(ep.released) : air[i] === 'tba' ? 'No date yet' : null) ||
      (p?.finished ? 'Watched' : going ? `${lengthWords(p!.duration - p!.position)} left` : null) ||
      (away ? 'Not here yet' : ep.local?.duration ? lengthWords(ep.local.duration) : t.runtime ? lengthWords(runtimeToSeconds(t.runtime) || 0) : '');
    const mine = place.ep === ep && place.begun && !place.done ? (place.resume ? "You're here" : 'Up next') : null;
    return {ep, title: epName(ep), sub, share: job ? job.share : going ? p!.position / p!.duration : null, seen: !!p?.finished, waits, away, coming: !!job, here: !!ep.local, mine};
  });
}
/** "Episodes 1 to 3, watched": what the fold holds. */
export const foldWords = (t: Title, s: ProfileState | null, season: SeasonOf, n: number): string =>
  `Episodes ${season.episodes[0].episode} to ${season.episodes[n - 1].episode}${season.episodes.slice(0, n).every(e => isWatched(t, s, e)) ? ', watched' : ''}`;
/** Where a season opens: at the episode Play stands for, else at the first one not seen. What comes before
 *  it, when that is two or more, is one card. */
export function foldAt(t: Title, s: ProfileState | null, season: SeasonOf, place: Place): number {
  const own = place.ep && !place.done ? season.episodes.indexOf(place.ep) : -1;
  const at = own >= 0 ? own : season.episodes.findIndex(e => !isWatched(t, s, e));
  return at >= 2 ? at : 0;
}

// ---- one file, told from another ------------------------------------------------------------------------------
const AUDIO: Record<string, string> = {truehd: 'TrueHD', dts: 'DTS', eac3: 'Dolby Digital+', ac3: 'Dolby Digital'};
const PICTURE: Record<string, string> = {'dolby-vision': 'Dolby Vision', hdr10: 'HDR10', hlg: 'HLG'};
export const tierOf = (c: Copy): string => {
  const r = resBadge(c.height, c.width);
  return r === 'HD' ? '1080p' : r || 'This copy';
};
export const copyWords = (c: Copy): string => {
  const a = c.audio;
  const codec = (a && a.codec) || '';
  const sound = a?.atmos ? 'Dolby Atmos' : a?.dtsx ? 'DTS:X' : codec === 'dts' && /hd|ma/i.test(a?.profile || '') ? 'DTS-HD' : AUDIO[codec];
  return [PICTURE[c.video?.hdr || ''], sound].filter(Boolean).join(', ') || c.fileName || '';
};
/** The files that are here of the film, or of this episode. */
export const copiesOf = (t: Title, ep: Ep | null): Copy[] => (ep ? ep.files : t.lib ? t.lib.versions || [t.lib] : []);

// ---- the films it belongs with ----------------------------------------------------------------------------------
const ORDER = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'];
const COUNT = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** "Second of three. Before this: Before Sunrise" */
export const seriesWords = (at: number, total: number, before?: string | null, after?: string | null) =>
  (total <= 10 ? `${ORDER[at - 1]} of ${COUNT[total]}` : `Number ${at} of ${total}`) + (before ? `. Before this: ${before}` : after ? `. After this: ${after}` : '');
