// "When it's ready", for a title the server does not have yet: the size, when it was never asked, then the
// wish (wishes.ts).
import {api} from '../../api';
import {showToast} from '../../toast';
import {choose} from './choose';
import type {OfflineQuality, Option} from './rules';
import {offlinePrefs, phoneSays} from './store';
import {addWish, removeWish, wishOf} from './wishes';
import {wishOn, WishTarget} from './wishRules';

/** The size it will come at; null when the question was closed. */
export async function sizeFor(t: WishTarget, times = 1): Promise<OfflineQuality | null> {
  const known = offlinePrefs().quality;
  if (known !== 'ask') return known;
  const {options} = await api
    .offlineWishOptions({type: t.type, imdbId: t.imdbId, season: t.season, episode: t.episode, duration: t.duration, hevc: (await phoneSays()).hevc})
    .catch(() => ({options: [] as Option[]}));
  const said = await choose({options: options?.length ? options : [{quality: '720', sizeBytes: 0}], size: null, sounds: [], times});
  return said && said.size;
}

/** It is waited for, or not any more. */
export async function toggleWish(t: WishTarget, name: string) {
  try {
    const w = wishOf(t);
    if (w && wishOn(w)) {
      await removeWish(w.id);
      return showToast(`${name} stays off this device`);
    }
    const size = await sizeFor(t);
    if (!size) return;
    await addWish(t, size);
    showToast("It downloads by itself when it's ready");
  } catch {
    showToast("That didn't work. Try again.");
  }
}
