// What Home's first screen says about the title it carries (the website's screens/home.js leadSpec,
// pickSpec). Pure.
import type {HeroItem} from './api';

export type LeadWords = {
  name: string;
  /** The catalogue's number, for its artwork and its drawn name. */
  imdb: string | null;
  small: string;
  big: string;
  /** Seconds until it is over, started now; 0 when nobody knows. */
  runs: number;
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
/** "2 h 14 min" */
export const lengthWords = (s: number) => {
  const m = Math.max(1, Math.round(s / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
};

let clock24: boolean | undefined;
/** The device's own clock counts to 24 (or to 12); not said: as its language does. */
export const setClock24 = (on?: boolean) => (clock24 = on);
/** "ends 22:41": what a start now would mean for the evening. */
export const endsWords = (seconds: number, now = Date.now()) =>
  `ends ${new Date(now + seconds * 1000).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit', ...(clock24 === undefined ? null : {hourCycle: clock24 ? 'h23' : 'h12'})})}`;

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
    small: episode
      ? `${i.upNext ? 'Up next \u00b7 ' : ''}S${i.season} E${i.episode}${i.showTitle && i.title && i.title !== i.showTitle ? ` \u00b7 ${i.title}` : ''}`
      : [i.rating ? `\u2605 ${i.rating}` : null, i.year, ...(i.genres || []).slice(0, 2)].filter(Boolean).join(' \u00b7 '),
    big: share > 0 ? `${lengthWords(p!.duration - p!.position)} left` : runs ? lengthWords(runs) : '',
    runs: share > 0 ? p!.duration - p!.position : runs,
    share,
    act: share > 0 && p!.position > 10 ? 'Resume' : opens && !i.seriesKey ? 'Have a look' : 'Play',
    opens,
    page: opens ? null : episode ? 'Episodes' : 'Details',
  };
}
