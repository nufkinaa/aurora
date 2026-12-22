// Google in a browser tab (a Custom Tab). The proof is made here and kept on the phone first; the tab ends
// at aurora-phone://auth/google?code=…, and the code is traded with the proof. Without a browser that can
// do it, a code on this screen does (GoogleCode.tsx).
import AsyncStorage from '@react-native-async-storage/async-storage';
import {api, GoogleOutcome} from '../../api';
import {phoneNative} from '../native';
import {GoogleIntent, readPending} from './handoff';

const KEY = 'aurora.phone.googlePending';
export const NOT_FINISHED = "Google didn't finish. Try again.";

/** false: nothing on this phone can open it. */
export async function openGoogleTab(intent: GoogleIntent): Promise<boolean> {
  const {verifier, challenge} = await phoneNative.googlePkce();
  await AsyncStorage.setItem(KEY, JSON.stringify({verifier, intent, startedAt: Date.now()}));
  const ok = await phoneNative.openAuthTab(api.googleAppStartUrl(intent, challenge));
  if (!ok) await dropPending();
  return ok;
}

const pending = async () => readPending(await AsyncStorage.getItem(KEY).catch(() => null), Date.now());
/** What the tab this phone is waiting for was opened for. */
export const pendingIntent = async (): Promise<GoogleIntent | null> => (await pending())?.intent || null;
export const dropPending = () => AsyncStorage.removeItem(KEY).catch(() => {});

/** Trades the tab's code. null: nothing was waiting for it here, or for too long. Used once, whatever
 *  comes of it. */
export async function finishGoogleTab(code: string): Promise<GoogleOutcome | null> {
  const p = await pending();
  await dropPending();
  return p ? api.googleAppFinish(code, p.verifier) : null;
}
