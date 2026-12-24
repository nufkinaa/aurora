// What a title says of itself where it stands large: the suggestion on Home (the website's screens/home.js
// pickSpec), and in a card of Continue Watching. Pure.
import type {HeroItem} from './api';
import {lengthWords} from './when';

/**
 * A text from outside, as a browser would show it: Cinemeta sends "Josh O&apos;Connor", TMDB two spaces where a
 * dash was. `<Text>` shows both as they are. (The five signs that occur, no general decoder.)
 */
export const plainText = (t?: string | null) => (t && /&|\s\s/.test(t) ? decoded(t) : t || '');
const decoded = (t: string) =>
  t
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ');

export const imdbOf = (i: HeroItem): string | null => (/tt\d+/.exec(`${i.imdbId || ''} ${i.seriesKey || ''}`) || [null])[0];
export const nameOf = (i: HeroItem): string => String(i.showTitle || i.title || '');

/** A suggestion: why this one (the server's own reason, or none), what it is, and what it is about. */
export const pickWords = (i: HeroItem) => ({
  name: nameOf(i),
  why: i.why || null,
  score: i.rating ? String(i.rating) : null,
  facts: [i.year ? String(i.year) : null, i.type === 'show' ? 'Show' : i.duration ? lengthWords(i.duration) : null, i.genres?.[0]].filter(Boolean) as string[],
  story: plainText(i.synopsis) || null,
});

/** The file a film plays from at once, or null: a show, and a title that is not here, open their page. */
export const copyOf = (i: HeroItem): string | null =>
  i.type !== 'movie' || String(i.id).startsWith('torrent|') ? null : (i.source !== 'stream' ? i.id : i.inLibrary) || null;

/** An episode, a film or a stream chosen once that the player can take as it is. */
export const playsAtOnce = (i: HeroItem) =>
  (i.source !== 'stream' || !!i.inLibrary || String(i.id).startsWith('torrent|')) && (i.type !== 'show' || (i.season != null && i.episode != null));

/** What a card is called in the library, when it is here. */
export const libraryIdOf = (c: HeroItem): string | null =>
  c.source === 'stream' ? c.inLibrary || (c.away && c.showId) || null : /^(tt\d|torrent\||stream\|)/.test(String(c.id)) || !c.id ? c.inLibrary || null : c.id;

/** What somebody is in the middle of. `left`: seconds of it still to run (0: not known); `share`: how far through. */
export function goingWords(i: HeroItem) {
  const p = i.upNext ? null : i.progress;
  const on = p && p.duration > 0 && !p.finished && p.position > 10 ? p : null;
  const episode = i.season != null && i.episode != null;
  const title = i.away ? i.episodeTitle : i.title; // (one that is not here yet comes as its show)
  const left = on ? on.duration - on.position : i.upNext ? i.duration || 0 : 0;
  return {
    number: episode ? `S${i.season} E${i.episode}` : null,
    /** the episode's own name */
    called: episode && title && title !== i.showTitle ? title : null,
    much: on ? `${lengthWords(left)} left` : i.upNext ? 'Up next' : null,
    left,
    share: on ? Math.min(1, on.position / on.duration) : null,
  };
}
