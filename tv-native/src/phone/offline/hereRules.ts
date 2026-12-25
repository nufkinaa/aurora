// What stands under "On this device": a poster a title, a show's episodes together. What you are in the
// middle of comes first, then what is still to watch, then what is watched. Pure.
import type {HeroItem} from '../../api';
import {lengthWords} from '../../when';
import {fmtSize, resumeFrom, ServerRow} from './rules';
import {isWatched} from './storage';
import type {Saved} from './store';

type Told = Record<string, ServerRow> | undefined;
/** Where it was left, here or on another device since. */
const placeOf = (c: Saved, told?: Told) => (isDone(c, told) ? 0 : resumeFrom(c, told?.[c.id]).position);
export const isDone = (c: Saved, told?: Told) => isWatched(c) || !!told?.[c.id]?.finished;
/** "1h 12m left · 1.2 GB" */
export const factsOf = (c: Saved, told?: Told) => {
  const at = placeOf(c, told);
  return [isDone(c, told) ? 'Watched' : at > 10 && c.duration > at ? `${lengthWords(c.duration - at)} left` : null, c.sizeBytes ? fmtSize(c.sizeBytes) : null].filter(Boolean).join(' · ');
};
export const inOrder = (a: Saved, b: Saved) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0);
export const code = (c: {season?: number | null; episode?: number | null}) => `S${c.season} E${c.episode}`;
/** Whose page a copy belongs to: the film's, or the show's. */
export const isEpisode = (c: Saved) => c.season != null && !!c.showId;
export const titleIdOf = (c: Saved): string => (isEpisode(c) ? c.showId! : c.id);
/** The picture that is on the phone with it; without one, where the picture is. */
export const coverOf = (c: Saved) => (c.coverFile ? `file://${c.coverFile}` : c.cover || null);

/** `eps`: one film, or a show's episodes. `next`: the one Play means. */
export type HereItem = HeroItem & {mark: string; eps: Saved[]; next: Saved};
/** What its page is opened with: the title, and of a show the episode that is next. */
export const cardOf = ({type, title, cover, progress, next}: HereItem): HeroItem => ({id: titleIdOf(next), type, title, cover, year: next.year || undefined, progress, ...(type === 'show' ? {season: next.season!, episode: next.episode!} : {})});
export function hereOf(copies: Saved[], told?: Told): HereItem[] {
  const titles = new Map<string, Saved[]>();
  for (const c of copies) {
    if (c.state !== 'done') continue;
    const key = c.season != null ? c.showId || c.showTitle || c.id : c.id;
    titles.set(key, [...(titles.get(key) || []), c]);
  }
  return [...titles]
    .map(([id, eps]) => {
      eps.sort(inOrder);
      const [c] = eps;
      const show = c.season != null && !!c.showTitle;
      const going = eps.find(e => placeOf(e, told) > 10);
      const seen = eps.map(e => isDone(e, told));
      const next = going || eps.slice(seen.lastIndexOf(true) + 1).find(e => !isDone(e, told)) || eps.find((_, i) => !seen[i]) || c;
      const at = placeOf(next, told);
      const item: HereItem = {
        id,
        type: show ? 'show' : 'movie',
        title: show ? c.showTitle! : c.title,
        cover: coverOf(c),
        progress: at > 10 ? {position: at, duration: next.duration, updatedAt: next.positionAt || 0} : undefined,
        mark: eps.length > 1 ? `${eps.length} episodes · ${fmtSize(eps.reduce((n, e) => n + (e.sizeBytes || 0), 0))}` : [show ? code(c) : null, factsOf(c, told)].filter(Boolean).join(' · '),
        eps,
        next,
      };
      return {item, rank: going ? 0 : seen.every(Boolean) ? 2 : 1, at: Math.min(...eps.map(e => e.savedAt || e.at))};
    })
    .sort((a, b) => a.rank - b.rank || b.at - a.at)
    .map(x => x.item);
}
