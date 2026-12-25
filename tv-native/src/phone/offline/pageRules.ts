// A title's page made of what is on this phone: what is kept of it beside its copies and when that is asked
// for again; and with no server, the title, how far one is and its episodes, as far as they are here. Pure
// (the website's js/offlinePage.js and js/title/data.js).
import type {DiscoverMeta, HeroItem, Item, ProfileState, XrayPerson} from '../../api';
import {At, buildTitle, Ep, epCards, EpCard, findEp, isWatched, Place, placeIn, SeasonOf, Title} from '../../title/data';
import {coverOf, inOrder, isDone, isEpisode, titleIdOf} from './hereRules';
import {markOf, markWords, pctOf, resumeFrom} from './rules';
import type {Saved} from './store';

export const FACES = 12;
const STILLS = 40; // of the seasons that have a copy here; those of the copies always
const STORY = 400; // (an episode's: its menu shows less)
const MOST = 700000; // (Android reads no row of more than about two million bytes)
const OLD_MS = 14 * 86400e3; // asked for again after this: a season goes on
const AGAIN_MS = [15e3, 60e3, 600e3, 3600e3];

/** What is written down of a title. */
export type Words = {
  lib: Partial<Pick<Item, 'title' | 'year' | 'synopsis' | 'rating' | 'genres' | 'duration'>> | null;
  meta: DiscoverMeta | null;
  imdbId: string | null;
  people: XrayPerson[];
};
/** With its pictures: what each is of, and its file. */
export type Kept = Words & {pics: Record<string, string>};
/** `whole`: since when nothing is missing; `has`: the copies it was made for. */
export type Mark = {whole?: number; has: string[]; imdbId?: string | null};

/** The copies, a title at a time. */
export const titlesOf = (all: Saved[]) => {
  const out = new Map<string, Saved[]>();
  for (const c of all) out.set(titleIdOf(c), [...(out.get(titleIdOf(c)) || []), c]);
  return out;
};

// ---- keeping it ------------------------------------------------------------------------------------------------
export const wantsPage = (m: Mark | undefined, copies: Saved[], now: number) =>
  copies.some(c => c.state !== 'failed') && (!m?.whole || now - m.whole > OLD_MS || copies.some(c => !m.has.includes(c.id)));
/** How long after the n-th try that left something out the next one comes. */
export const againAfter = (n: number) => AGAIN_MS[Math.min(n, AGAIN_MS.length) - 1];

const some = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null)) as T;
const cut = (s?: string) => (s && s.length > STORY ? `${s.slice(0, STORY)}\u2026` : s);
export function wordsOf(lib: Item | null, meta: DiscoverMeta | null, imdbId: string | null, people: XrayPerson[], copies: Saved[]): Words {
  const here = new Set(copies.map(c => c.season));
  const words = (seasons: DiscoverMeta['seasons']): Words => ({
    lib: lib && some({title: lib.title, year: lib.year, synopsis: lib.synopsis, rating: lib.rating, genres: lib.genres, duration: lib.duration}),
    // (a trailer comes from the internet; who is in it has a line of its own)
    meta: meta && some({id: meta.id, type: meta.type, title: meta.title, year: meta.year, synopsis: meta.synopsis, rating: meta.rating, genres: meta.genres, runtime: meta.runtime, seasons}),
    imdbId,
    people: people.slice(0, FACES).map(({name, role, photo}) => some({name, role, photo})),
  });
  const seasons = meta?.seasons?.map(s => ({
    number: s.number,
    episodes: s.episodes.map(({season, episode, title, released, overview, thumbnail}) => some({season, episode, title, released, ...(here.has(s.number) ? {overview: cut(overview), thumbnail} : {})})),
  }));
  const all = words(seasons);
  return JSON.stringify(all).length < MOST ? all : words(seasons!.filter(s => here.has(s.number)));
}

/** A frame out of an episode's own file, for one the catalogue has no picture of. */
export const frameOf = (id: string, duration?: number) => `/img/frame/${encodeURIComponent(id)}?t=${Math.max(30, Math.floor((duration || 600) * 0.12))}`;
const at = (e: {season?: number | null; episode?: number | null}) => `${e.season}x${e.episode}`;
/** The episodes' pictures, those of the copies first: what each is of, and where it may come from. */
export function stillsOf({meta}: Words, copies: Saved[]): {of: string; from: string[]}[] {
  const eps = copies.filter(isEpisode).sort(inOrder);
  const own = new Map(eps.map(c => [at(c), c]));
  const theirs = (meta?.seasons || []).flatMap(s => s.episodes.map(e => ({of: at({season: s.number, episode: e.episode}), still: e.thumbnail})));
  const still = new Map(theirs.map(e => [e.of, e.still]));
  return [
    ...[...own].map(([of, c]) => ({of, from: [still.get(of), frameOf(c.id, c.duration)].filter((u): u is string => !!u)})),
    ...theirs.flatMap(e => (e.still && !own.has(e.of) ? [{of: e.of, from: [e.still]}] : [])).slice(0, Math.max(0, STILLS - own.size)),
  ];
}

// ---- the page, with no server -------------------------------------------------------------------------------------
export type HereTitle = {t: Title; people: XrayPerson[]; /** its drawn name: a file; null: it has none; undefined: not known */ name?: string | null};
/** What is here of it, and what was kept with that; without a page kept, what the copies themselves know. */
export function titleHere(copies: Saved[], kept: Kept | null): HereTitle {
  const file = (of: string) => (kept?.pics[of] ? `file://${kept.pics[of]}` : null);
  const done = copies.filter(c => c.state === 'done').sort(inOrder);
  const c = done[0] || copies[0];
  const show = isEpisode(c);
  const card: HeroItem & {duration?: number} = {
    title: show ? c.showTitle || c.title : c.title,
    year: c.year || undefined,
    duration: show ? undefined : c.duration,
    ...kept?.lib,
    id: titleIdOf(c),
    type: show ? 'show' : 'movie',
    cover: coverOf(c),
    backdrop: file('large'),
  };
  const numbers = [...new Set(done.map(e => e.season!))];
  const named = (e: Saved) => (e.title && e.title !== e.showTitle ? e.title : undefined);
  const lib: Item | null = show
    ? {...card, seasons: numbers.map(number => ({number, episodes: done.filter(e => e.season === number).map(e => ({id: e.id, season: number, episode: e.episode!, title: named(e), duration: e.duration, sizeBytes: e.sizeBytes}))}))}
    : done.length
    ? card
    : null;
  // (a picture that is not here may still be in the phone's own cache, under its address)
  const seasons = show ? withFrames(kept?.meta?.seasons || [], done).map(s => ({...s, episodes: s.episodes.map(e => ({...e, thumbnail: file(at({season: s.number, episode: e.episode})) || e.thumbnail}))})) : null;
  const meta: DiscoverMeta | null = kept?.meta || seasons?.length ? {...(kept?.meta || card), poster: null, backdrop: null, seasons} : null;
  return {
    t: buildTitle(card, lib, meta, kept?.imdbId || null),
    people: (kept?.people || []).map(p => ({...p, photo: (p.photo && file(p.photo)) || p.photo})),
    name: file('name') || (kept?.pics.large ? null : undefined), // (asked for after that one)
  };
}
type Seasons = NonNullable<DiscoverMeta['seasons']>;
/** With the episodes the catalogue does not know: their pictures have a place then. */
function withFrames(seasons: Seasons, done: Saved[]): Seasons {
  const known = new Set(seasons.flatMap(s => s.episodes.map(e => at({season: s.number, episode: e.episode}))));
  const more = done.filter(c => !known.has(at(c)));
  const add = (n: number) => more.filter(c => c.season === n).map(c => ({season: n, episode: c.episode!}));
  const numbers = new Set(seasons.map(s => s.number));
  return [...seasons.map(s => ({...s, episodes: [...s.episodes, ...add(s.number)]})), ...[...new Set(more.map(c => c.season!))].filter(n => !numbers.has(n)).map(number => ({number, episodes: add(number)}))];
}

/** How far this person is: what the copies know, and what the server said last. */
export function stateHere(copies: Saved[], told: ProfileState | null): ProfileState {
  const progress = {...told?.progress};
  for (const c of copies) {
    if (isDone(c, told?.progress)) progress[c.id] = {position: c.duration, duration: c.duration, finished: true, updatedAt: c.finishedAt || told?.progress?.[c.id]?.updatedAt || c.positionAt};
    else {
      const {position, updatedAt} = resumeFrom(c, told?.progress?.[c.id]);
      if (position) progress[c.id] = {position, duration: c.duration, updatedAt};
    }
  }
  return {...told, progress};
}

/** What Play means: among what is on this phone (`want`: the one the poster stood for, until it is seen). */
export function placeHere(t: Title, state: ProfileState, want: At | null): Place {
  const own = {...t, seasons: t.seasons.map(s => ({...s, episodes: s.episodes.filter(e => e.local)})).filter(s => s.episodes.length)};
  const asked = findEp(own, want);
  return placeIn(own, state, asked && !isWatched(t, state, asked) ? want : null);
}

/** A season with no server: what is here plays, and what is not says so. */
export const cardsHere = (t: Title, state: ProfileState, season: SeasonOf, place: Place, copies: Saved[]): EpCard[] =>
  epCards(t, state, season, () => null, false, place).map(card => {
    if (card.waits) return card;
    if (card.here) return {...card, sub: [card.sub, 'on this device'].filter(Boolean).join(', ')};
    const c = copies.find(x => x.season === card.ep.season && x.episode === card.ep.episode);
    return {...card, away: true, share: null, sub: c ? comingWords(c) : 'Not on this device'};
  });
/** Of one that is coming onto this phone: how far that is. */
export const comingWords = (c: Saved) => (markOf(c) === 'saving' ? `Downloading, ${pctOf(c.pct)}%` : markWords(markOf(c)));

/** The copy that plays: of the film (`ep` null), or of an episode. */
export const copyHere = (copies: Saved[], ep: Ep | null): Saved | null =>
  copies.find(c => c.state === 'done' && (ep ? isEpisode(c) && c.season === ep.season && c.episode === ep.episode : !isEpisode(c))) || null;
