// What Home's first screen says about the title it carries (the website's screens/home.js leadSpec,
// pickSpec). Pure.
import type {HeroItem} from './api';
import {lengthWords} from './when';

export type LeadWords = {
  name: string;
  /** The catalogue's number, for its artwork and its drawn name. */
  imdb: string | null;
  /** The public score. */
  score: string | null;
  small: string;
  big: string;
  /** Seconds of it still to run (0: not known). */
  left: number;
  /** How far through, 0 to 1. */
  share: number;
  /** The one button. `opens`: it leads to the title's page, there is nothing to play yet. */
  act: string;
  opens: boolean;
  /** The page behind it, when that is another place than the button's. */
  page: 'Episodes' | 'Details' | null;
};

const isEpisode = (i: HeroItem) => i.season != null && i.episode != null;
export const imdbOf = (i: HeroItem): string | null => (/tt\d+/.exec(`${i.imdbId || ''} ${i.seriesKey || ''}`) || [null])[0];

/** What a card is called in the library, when it is here. */
export const libraryIdOf = (c: HeroItem): string | null =>
  c.source === 'stream' ? c.inLibrary || (c.away && c.showId) || null : /^(tt\d|torrent\||stream\|)/.test(String(c.id)) || !c.id ? c.inLibrary || null : c.id;

export function leadWords(i: HeroItem): LeadWords {
  const p = i.upNext ? null : i.progress;
  const share = p && p.duration > 0 && !p.finished ? Math.min(1, p.position / p.duration) : 0;
  const episode = isEpisode(i);
  const here = i.source !== 'stream' || !!i.inLibrary || String(i.id).startsWith('torrent|');
  const opens = i.type === 'show' ? !episode || !here : !here;
  const runs = (p && p.duration) || i.duration || 0;
  return {
    name: String(i.showTitle || i.title || ''),
    imdb: imdbOf(i),
    score: !episode && i.rating ? String(i.rating) : null,
    small: episode
      ? `${i.upNext ? 'Up next \u00b7 ' : ''}S${i.season} E${i.episode}${i.showTitle && i.title && i.title !== i.showTitle ? ` \u00b7 ${i.title}` : ''}`
      : [i.year, ...(i.genres || []).slice(0, 2)].filter(Boolean).join(' \u00b7 '),
    big: share > 0 ? `${lengthWords(p!.duration - p!.position)} left` : runs ? lengthWords(runs) : '',
    left: share > 0 ? p!.duration - p!.position : runs,
    share,
    act: share > 0 && p!.position > 10 ? 'Resume' : opens && !i.seriesKey ? 'Have a look' : 'Play',
    opens,
    page: opens ? null : episode ? 'Episodes' : 'Details',
  };
}
