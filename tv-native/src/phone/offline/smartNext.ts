// "Keep the next episode with me" (a switch in Settings): finish an episode that is on this phone, and the
// next one downloads at the same size, or is waited for when the server does not have it yet. It only adds.
// Looked at when Aurora opens or comes back, and when the player of a copy closes (lifecycle.ts).
import AsyncStorage from '@react-native-async-storage/async-storage';
import {api, getActiveProfile} from '../../api';
import {showToast} from '../../toast';
import {listOffline, noteFinishedFromServer, offlineFor, offlinePrefs, saveItemOf, saveOffline} from './store';
import {copyName} from './rules';
import {readNext, smartCandidates} from './storage';
import {addWish} from './wishes';

const DONE_KEY = 'aurora.offline.smartnext.done';
let checking = false;

const readDone = async (): Promise<Set<string>> => {
  try {
    const raw = await AsyncStorage.getItem(DONE_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
};
const mark = async (id: string, on = true) => {
  const d = await readDone();
  if (on) d.add(id);
  else d.delete(id);
  AsyncStorage.setItem(DONE_KEY, JSON.stringify([...d].slice(-400))).catch(() => {});
};

/** Look now. → how many next episodes were saved or wished for. Never throws. */
export async function checkSmartNext(): Promise<number> {
  const p = offlinePrefs();
  const profileId = getActiveProfile();
  if (!p.keepNext || !profileId || checking) return 0;
  checking = true;
  let n = 0;
  try {
    let progress: Record<string, {position?: number; duration?: number; finished?: boolean; updatedAt?: number}> = {};
    try {
      progress = ((await api.state(profileId)).progress || {}) as typeof progress;
      noteFinishedFromServer(progress);
    } catch {} // no server: what this phone saw is all there is (and nothing can be saved now anyway)
    const todo = smartCandidates(listOffline(), profileId, p.keepNextAt || 0, await readDone(), progress);
    for (const it of todo) {
      if (getActiveProfile() !== profileId) break;
      await mark(it.id);
      const r = await nextFor(it).catch(() => false as const);
      if (r === 'offline') {
        await mark(it.id, false); // the next chance asks again
        break;
      }
      if (r) n++;
    }
  } finally {
    checking = false;
  }
  return n;
}

async function nextFor(it: ReturnType<typeof listOffline>[number]): Promise<boolean | 'offline'> {
  let r: unknown;
  try {
    r = await api.nextEpisode({id: it.id});
  } catch {
    return 'offline';
  }
  const next = readNext(r);
  if (!next) return false;
  if (next.kind === 'library') {
    const here = offlineFor(next.id);
    if (here && here.state !== 'failed') return false;
    let item;
    try {
      item = await api.item(next.id, it.profileId);
    } catch {
      return 'offline';
    }
    if (!item) return false;
    const copy = saveItemOf(item, {showId: item.showId || it.showId, showTitle: item.showTitle || it.showTitle, cover: it.cover || item.cover || item.poster});
    showToast(`Downloading ${copyName(copy)} for you`);
    const res = await saveOffline(copy, async () => null, {quality: it.quality, kept: 'next'});
    return res === 'started';
  }
  try {
    await addWish({type: 'show', imdbId: next.imdbId, season: next.season, episode: next.episode, title: next.title || `Episode ${next.episode}`, showTitle: it.showTitle || null, poster: it.cover || null}, it.quality);
    showToast(`${it.showTitle} S${next.season} E${next.episode} isn't here yet. It downloads when it is.`);
    return true;
  } catch {
    return false;
  }
}
