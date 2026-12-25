// What moves by itself while a profile is in: when Aurora opens, comes back to the front, or its socket is
// back, what was cut off carries on, what was waited for downloads, and the next episode is looked for.
import {AppState} from 'react-native';
import {getActiveProfile} from '../../api';
import {peekMe} from '../../navSection';
import {personNow} from '../../personSync';
import {onMessage} from '../../realtime';
import {startNews} from './news';
import {followPages, startPages} from './pages';
import {checkSmartNext} from './smartNext';
import {carryOn, onOfflinePrefs, setLanguages} from './store';
import {armWishes, onWishMessage, syncWishes} from './wishes';

export function startOfflineLife(profileId: string): () => void {
  // what they hear: the language they chose in the player last; what they read: their subtitles'
  setLanguages(() => {
    const heard = (peekMe(getActiveProfile() || '')?.prefs as {audioLang?: unknown} | undefined)?.audioLang;
    const read = personNow()?.subLang;
    return {heard: typeof heard === 'string' ? heard : null, read: read === 'any' ? null : read};
  });
  const disarm = armWishes(profileId);
  const all = () => {
    if (getActiveProfile() !== profileId) return;
    carryOn();
    followPages();
    syncWishes().catch(() => {});
    checkSmartNext().catch(() => 0);
  };
  // (a moment after the first screen: the first screen's own requests go first)
  const first = setTimeout(all, 1500);
  const fg = AppState.addEventListener('change', st => {
    if (st === 'active') all();
  });
  const offs = [
    startNews(),
    startPages(),
    onMessage('welcome', () => all()),
    onMessage('offline_wish', m => onWishMessage(m as never)),
    onMessage('offline_wish_removed', m => onWishMessage(m as never)),
    onOfflinePrefs(p => {
      if (p.keepNext) checkSmartNext().catch(() => 0);
    }),
  ];
  return () => {
    clearTimeout(first);
    fg.remove();
    for (const off of offs) off();
    disarm();
  };
}

/** The player of a copy has closed: an episode may just have been finished. */
export const afterOfflinePlay = () => setTimeout(() => checkSmartNext().catch(() => 0), 1500);
