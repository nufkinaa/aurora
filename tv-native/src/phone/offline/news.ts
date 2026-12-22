// What the phone says about its copies: one is here (with the press that plays it), several are, one did not
// come. Not on Downloads, where one sees it.
import AsyncStorage from '@react-native-async-storage/async-storage';
import {getActiveProfile} from '../../api';
import {registerProfileCache} from '../../profileScope';
import {navRef} from '../../rootNav';
import {overlayOpen} from '../../overlay';
import {showToast} from '../../toast';
import {pushPhone} from '../nav';
import {tabNow} from '../tabs';
import {copyName, failWords} from './rules';
import {onOfflineNews, offlinePrefs, Saved, setOfflinePrefs} from './store';

const route = () => (navRef.isReady() ? navRef.getCurrentRoute()?.name : undefined);
const looking = () => route() === 'Downloads' || (route() === 'Home' && tabNow() === 'downloads');
const open = {label: 'Open', onPress: () => pushPhone('Downloads')};

// ---- several that were asked for together are spoken of together ----
type Batch = {waiting: Set<string>; done: number; failed: string | null; noun: string; of: string};
let batches: Batch[] = [];
/** "3 episodes of Silo", "4 titles" */
const count = (n: number, b: Batch) => `${n} ${b.noun}${n === 1 ? '' : 's'}${b.of}`;
export const batchOf = (ids: string[], noun: string, of = '') => {
  if (ids.length > 1) batches.push({waiting: new Set(ids), done: 0, failed: null, noun, of});
};
/** Was it one of several? Then the last of them speaks. */
const together = (it: Saved, how: 'landed' | 'failed' | 'stopped') => {
  const b = batches.find(x => x.waiting.has(it.id));
  if (!b) return false;
  b.waiting.delete(it.id);
  if (how === 'landed') b.done++;
  if (how === 'failed') b.failed = failWords(it.error);
  if (b.waiting.size) return true;
  batches = batches.filter(x => x !== b);
  if (b.failed) showToast(b.failed.startsWith('Not enough') ? b.failed : `Not all of them downloaded. ${count(b.done, b)} did.`, undefined, 5200, open);
  else if (b.done && !looking()) showToast(`${count(b.done, b)} ${b.done === 1 ? 'is' : 'are'} on this device`, undefined, 5200, open);
  return true;
};

// ---- one by one ----
let last = {at: 0, n: 0};
function landed(it: Saved) {
  if (!together(it, 'landed') && !looking()) {
    last = Date.now() - last.at < 5200 ? {at: Date.now(), n: last.n + 1} : {at: Date.now(), n: 1};
    if (last.n > 1) showToast(`${last.n} downloads are on this device`, undefined, 5200, open);
    else showToast(`${copyName(it)} is on this device`, undefined, 5200, {label: 'Play', onPress: () => pushPhone('OfflinePlayer', {id: it.id})});
  }
  if (!it.kept && it.showId && it.episode != null) {
    clearTimeout(offer);
    offer = setTimeout(offerNext, 6200);
  }
}
// asked once on a phone, never over a film or a sheet (then the next one that lands asks)
const ASKED = 'aurora.offline.next.asked';
let offer: ReturnType<typeof setTimeout> | undefined;
async function offerNext() {
  if (offlinePrefs().keepNext || overlayOpen() || /Player/.test(route() || '') || (await AsyncStorage.getItem(ASKED))) return;
  await AsyncStorage.setItem(ASKED, '1');
  showToast('Keep the next episode with you from now on?', undefined, 8000, {
    label: 'Yes',
    onPress: () => {
      setOfflinePrefs({keepNext: true});
      showToast('Finish one, and the next one downloads');
    },
  });
}

// (the next profile hears nothing of the last one's)
registerProfileCache('phone/offline/news', () => {
  batches = [];
  last = {at: 0, n: 0};
  clearTimeout(offer);
  offer = undefined;
});

let rested = 0;
let delivered = 0;
export const startNews = () =>
  onOfflineNews(n => {
    if (n.kind === 'delivered') {
      if (Date.now() - delivered > 60000) showToast('Connected again. Where you stopped is saved.');
      delivered = Date.now();
      return;
    }
    if (n.it.profileId !== getActiveProfile()) return;
    const name = copyName(n.it);
    if (n.kind === 'landed') landed(n.it);
    else if (n.kind === 'stopped') together(n.it, 'stopped');
    else if (n.kind === 'rests') {
      if (Date.now() - rested > 10000) showToast(`No connection. ${batches.some(b => b.waiting.has(n.it.id)) ? 'The rest' : name} carries on by itself when it's back.`, undefined, 5200);
      rested = Date.now();
    } else if (!together(n.it, 'failed') && n.it.kept !== 'wish') {
      // (one that was waited for is tried again by itself)
      const why = failWords(n.it.error);
      showToast(why.startsWith('Not enough') ? why : `${name} didn't download`, undefined, 5200, looking() ? undefined : open);
    }
  });
