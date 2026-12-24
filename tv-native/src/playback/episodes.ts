// The show's episodes over the film: what the TV's sheet and the phone's panel both know of them.
import {api, Episode, Item, ProfileState} from '../api';
import type {NextEp} from '../playerRules';
import type {Session} from './session';

/** Seen this far, it counts as watched. */
export const SEEN = 0.95;
export type Names = Map<string, string | undefined>;
const bare = (title?: string | null) => !title || /^Episode \d+$/.test(title);

/** The names the files do not have, as the catalogue has them; null: nothing is missing, or nobody to ask. */
export const namesOf = async (show: Item): Promise<Names | null> => {
  if (!show.imdbId || !(show.seasons || []).some(s => s.episodes.some(e => bare(e.title)))) return null;
  const m = await api.discoverMeta('series', show.imdbId);
  return new Map((m.seasons || []).flatMap(s => s.episodes).map(e => [`${e.season}x${e.episode}`, e.title]));
};
export const nameIn = (e: Episode, names: Names) => (bare(e.title) ? names.get(`${e.season}x${e.episode}`) : e.title) || `Episode ${e.episode}`;

export const asNext = (e: Episode, name?: string | null): NextEp => ({kind: 'library', id: e.id, season: e.season, episode: e.episode, name: bare(name) ? '' : name!, label: `S${e.season} E${e.episode}`});

/** How much of it this person has seen. */
export const seenOf = (p: Session, e: Episode, places: ProfileState['progress']) => {
  if (e.id === p.id) return p.dur ? p.cur / p.dur : 0;
  const at = places?.[e.id];
  // (left in its credits it is watched, as on its page and on Home: the server says so)
  if (at?.finished) return 1;
  return at?.duration ? at.position / at.duration : 0;
};
