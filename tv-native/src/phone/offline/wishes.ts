// The titles this phone waits for (wishRules.ts): kept by the server, and each one downloads by itself when
// the server has it. Only while a profile is in: a change of profile drops the list at once, and an answer
// that was asked for the last one is thrown away (`gen`).
import {Platform} from 'react-native';
import {useEffect, useState} from 'react';
import {api, getActiveProfile, OfflineWish} from '../../api';
import {registerProfileCache} from '../../profileScope';
import {loadDevice} from '../../remote/identity';
import {offlineFor, onOfflineNews, phoneSays, saveItemOf, saveOffline} from './store';
import {ACTIVE_STATES} from './rules';
import {wishBody, wishFor, wishMessage, wishesToSave, WishTarget} from './wishRules';

let wishes: OfflineWish[] = [];
const subs = new Set<(l: OfflineWish[]) => void>();
// the profile the wishes are read for (null: none is in — nothing is read or saved)
let armed: string | null = null;
// bumped by every profile change: an answer that comes back for an older one is dropped
let gen = 0;
// wishes whose copy is being saved here now (wish id → the library item)
const busy = new Map<string, string>();
let syncing: Promise<number> | null = null;

const emit = () => {
  for (const fn of [...subs]) fn(wishes);
};
registerProfileCache('phone/offline/wishes.ts', () => {
  wishes = [];
  armed = null;
  gen++;
  busy.clear();
  syncing = null;
  emit();
});

export function useWishes(): OfflineWish[] {
  const [l, setL] = useState(wishes);
  useEffect(() => {
    subs.add(setL);
    setL(wishes);
    return () => {
      subs.delete(setL);
    };
  }, []);
  return l;
}
export const listWishes = () => wishes;
export const wishOf = (t: Pick<WishTarget, 'type' | 'imdbId' | 'season' | 'episode'>) => wishFor(wishes, t);

const device = async () => {
  const d = await loadDevice();
  const c = (Platform.constants || {}) as {Model?: string};
  return {id: d.id, name: c.Model ? String(c.Model) : 'Android phone'};
};
const upsert = (w: OfflineWish) => {
  const i = wishes.findIndex(x => x.id === w.id);
  wishes = i >= 0 ? wishes.map((x, k) => (k === i ? w : x)) : [...wishes, w];
  emit();
};

/** This device waits for a title still on its way to the library. */
export async function addWish(t: WishTarget, quality: string): Promise<OfflineWish | null> {
  const profileId = getActiveProfile();
  if (!profileId) throw new Error('pick a profile first');
  const [d, says] = await Promise.all([device(), phoneSays()]);
  const r = await api.offlineWishAdd(profileId, wishBody(t, quality, d, says));
  if (r && r.error) throw new Error(r.error);
  if (r && r.wish && profileId === getActiveProfile()) {
    upsert(r.wish);
    if (r.wish.state === 'ready') syncWishes().catch(() => {});
  }
  return (r && r.wish) || null;
}

/** Not wanted any more; a season's own episodes go with it. */
export async function removeWish(id: string) {
  wishes = wishes.filter(w => w.id !== id && w.parentId !== id);
  emit();
  const profileId = getActiveProfile();
  if (profileId) await api.offlineWishRemove(profileId, id).catch(() => {});
}

// ---------- acting on them ----------
const hereState = (libraryId: string): 'done' | 'moving' | null => {
  const c = offlineFor(libraryId);
  return !c ? null : c.state === 'done' ? 'done' : ACTIVE_STATES.includes(c.state) || c.state === 'paused' ? 'moving' : null;
};

/** Ask for this device's wishes and save every ready one by itself (one after another). */
export function syncWishes(): Promise<number> {
  if (syncing) return syncing;
  const run: Promise<number> = (async () => {
    const profileId = armed;
    if (!profileId || profileId !== getActiveProfile()) return 0;
    const g = gen;
    let list: OfflineWish[];
    try {
      const d = await device();
      list = (await api.offlineWishes(profileId, d.id)).wishes || [];
    } catch {
      return 0;
    }
    if (g !== gen || armed !== profileId) return 0; // (the profile changed meanwhile: not this one's)
    wishes = list;
    emit();
    let n = 0;
    for (const w of wishesToSave(list, hereState, new Set(busy.keys()))) {
      if (g !== gen) break;
      if (await saveWish(w, profileId)) n++;
    }
    return n;
  })().finally(() => {
    if (syncing === run) syncing = null; // (a run for the last profile never clears the next one's)
  });
  syncing = run;
  return run;
}

// (the server is told once the copy is here: below)
async function saveWish(w: OfflineWish, profileId: string): Promise<boolean> {
  const id = w.libraryId!;
  if (hereState(id) === 'done') {
    await api.offlineWishSaved(profileId, w.id).catch(() => {});
    if (profileId === armed) {
      wishes = wishes.filter(x => x.id !== w.id);
      emit();
    }
    return false;
  }
  busy.set(w.id, id);
  try {
    const item = await api.item(id, profileId);
    if (!item || profileId !== getActiveProfile()) return busy.delete(w.id), false;
    const r = await saveOffline(
      saveItemOf(item, {showTitle: item.showTitle || w.showTitle, season: item.season ?? w.season, episode: item.episode ?? w.episode, cover: item.cover || item.poster || w.poster}),
      async () => null,
      {quality: w.readyQuality || w.quality, kept: 'wish'},
    );
    if (r !== 'started' && r !== 'already') busy.delete(w.id);
    return r === 'started';
  } catch {
    busy.delete(w.id); // (the wish stays ready: it is tried again)
    return false;
  }
}

// a copy a wish asked for is here: the wish ends
onOfflineNews(n => {
  if (n.kind !== 'landed') return;
  const it = n.it;
  const ended = new Set<string>();
  for (const [wid, lib] of busy) {
    if (lib !== it.id) continue;
    busy.delete(wid);
    ended.add(wid);
  }
  // (a save that carried on by itself after a restart was not started here: its wish too)
  for (const w of wishes) if (w.state === 'ready' && w.libraryId === it.id) ended.add(w.id);
  if (!armed || it.profileId !== armed || !ended.size) return;
  for (const wid of ended) api.offlineWishSaved(armed, wid).catch(() => {});
  wishes = wishes.filter(x => !ended.has(x.id));
  emit();
});

/** The socket's word: only this device's wishes. */
export async function onWishMessage(msg: {type?: string; wish?: OfflineWish; id?: string; deviceId?: string}) {
  if (!armed) return;
  const g = gen;
  const d = await device();
  if (g !== gen) return;
  const m = wishMessage(msg, d.id);
  if (!m) return;
  if (m.kind === 'remove') {
    wishes = wishes.filter(x => x.id !== m.id);
    emit();
    return;
  }
  if (m.wish.profileId && m.wish.profileId !== armed) return;
  upsert(m.wish);
  if (m.wish.state === 'ready') syncWishes().catch(() => {});
}

/** The wishes run for this profile from now (Main's mount); the returned function stops them. */
export function armWishes(profileId: string): () => void {
  armed = profileId;
  gen++;
  syncWishes().catch(() => {});
  const mine = gen;
  return () => {
    if (gen === mine) {
      armed = null;
      gen++;
    }
  };
}

