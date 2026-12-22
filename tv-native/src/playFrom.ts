// Play from a list: what is here starts, a show goes on where you are in it, and what is not here
// opens its page with Play pressed.
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {api, HeroItem} from './api';
import {nextEpisode} from './finds';
import {canNavigate} from './navLock';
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
    const [show, state] = await Promise.all([api.item(copy, profileId), api.state(profileId).catch(() => null)]);
    const next = nextEpisode(show, state?.progress || {});
    if (next?.id) file(next.id, next);
    else page();
  } catch {
    page();
  }
}
