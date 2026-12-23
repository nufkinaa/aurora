// Play from a list: what is here starts, a show goes on where you are in it, and what is not here
// opens its page with Play pressed.
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {api, HeroItem} from './api';
import type {CalendarEntry} from './calendar';
import {nextEpisode} from './finds';
import {canNavigate} from './navLock';
import {warmStart} from './playback/ahead';
import type {RootStackParamList} from './navigation';

type Nav<R extends keyof RootStackParamList> = NativeStackNavigationProp<RootStackParamList, R>;
type At = {season?: number | null; episode?: number | null; id?: string | null};
const copyOf = (i: HeroItem) => i.inLibrary || (i.source === 'stream' || !i.id || /^(torrent\||disc:|tt\d)/.test(String(i.id)) ? null : i.id);

export async function playFrom<R extends keyof RootStackParamList>(nav: Nav<R>, profileId: string, item: HeroItem, at: At | null = null) {
  const file = (id: string, e?: At | null) => {
    if (canNavigate(nav as never)) nav.push('Player', {id, title: e?.season != null && e.episode != null ? `${item.title} · S${e.season} E${e.episode}` : item.title});
  };
  const page = () => {
    const named = at?.season != null ? {season: at.season, episode: at.episode ?? 1} : null;
    if (canNavigate(nav as never)) nav.push('Detail', {item: {...item, ...named}, save: true});
  };
  const copy = copyOf(item);
  if (at?.id) return file(at.id, at);
  if (item.type !== 'show') return copy ? file(copy) : page();
  if (!copy || at) return page();
  try {
    // (both are here already where the focus rested on Play)
    const [show, state] = await Promise.all([api.item(copy, profileId), api.stateIfFresh(profileId, 30000) || api.state(profileId)]);
    const next = nextEpisode(show, state.progress || {});
    if (next?.id) file(next.id, next);
    else page();
  } catch {
    page();
  }
}

/** What that Play and the player will ask, asked while the focus is on it. */
export async function warmPlay(profileId: string, item: HeroItem, at: At | null = null) {
  const copy = at ? at.id : copyOf(item);
  if (!copy) return;
  try {
    const show = item.type === 'show' && !at;
    const [it, state] = await Promise.all([show ? api.item(copy, profileId) : null, api.stateIfFresh(profileId, 10000) || api.state(profileId)]);
    const id = it ? nextEpisode(it, state.progress || {})?.id : copy;
    if (id) warmStart(id, profileId, state.progress?.[id]);
  } catch {}
}

/** Play on a line of the calendar: the first of that day's episodes. */
export const playEntry = <R extends keyof RootStackParamList>(nav: Nav<R>, profileId: string, e: CalendarEntry) => {
  const first = e.type === 'show' ? e.episodes?.[0] || {season: e.season, episode: e.episode} : null;
  return playFrom(nav, profileId, {...e.item, imdbId: e.imdbId}, e.play ? {...first, ...e.play} : first);
};

/** What that Play will do, in words: "Play", "Resume", "Play S3 E4". Only what is here can say more. */
export async function playWordFor(profileId: string, item: HeroItem): Promise<string> {
  const copy = copyOf(item);
  if (!copy) return 'Play';
  try {
    const [show, state] = await Promise.all([item.type === 'show' ? api.item(copy, profileId) : null, api.state(profileId)]);
    const all = state.progress || {};
    const next = show && nextEpisode(show, all);
    const p = all[show ? next?.id || '' : copy];
    const word = p && !p.finished && p.position > 10 ? 'Resume' : 'Play';
    const begun = word === 'Resume' || (show?.seasons || []).some(s => (s.episodes || []).some(e => all[e.id]?.finished));
    return next && begun ? `${word} S${next.season} E${next.episode}` : word;
  } catch {
    return 'Play';
  }
}
