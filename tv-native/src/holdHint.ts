// A held OK is the only way to a card's menu, and nothing on the screen says so. Said once per TV:
// when the remote first rests on a card, and never to somebody who already found it.
import AsyncStorage from '@react-native-async-storage/async-storage';
import {whenSettled} from './settle';
import {showToast} from './toast';

const KEY = 'aurora.holdHint';
const REST_MS = 3000;
let known: Promise<boolean> | null = null; // (read once: a card's focus must cost nothing)
let done = false;
let withdraw: (() => void) | null = null;

/** The hint has been given, or was not needed. */
export const holdKnown = () => {
  if (done) return;
  done = true;
  withdraw?.();
  AsyncStorage.setItem(KEY, '1').catch(() => {});
};

/** A card has the focus. */
export const cardFocused = () => {
  if (done || withdraw) return;
  withdraw = whenSettled(async () => {
    known = known || AsyncStorage.getItem(KEY).then(v => !!v, () => true);
    if (await known) done = true;
    if (done) return;
    holdKnown();
    showToast('Hold OK on a picture for more', undefined, 6000);
  }, REST_MS);
};
