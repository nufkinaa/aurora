// What every way in ends with, and what the door remembers from one start to the next.
import {useCallback, useRef} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {getAuthMode, Profile, SigninResult} from '../../api';
import {clearKidsLock, loadKidsLock, pushRecentProfile, saveKidsLock} from '../../storage';

export type OnSignedIn = (profileId: string, token: string, session: string, extra?: {mustReset?: boolean; typed?: string | null}) => void;

// This profile signs in with Google and has no password yet: the new-password page asks for no old one.
// (After a relaunch /api/me says it.)
let setupFor: string | null = null;
export const isPasswordSetup = (profileId: string) => setupFor === profileId;

/** Who signed in here last. A server that wants a sign-in shows no faces before one, so the door keeps it. */
export type Last = {as: string; name: string; avatar?: string; color?: string};
const LAST = 'aurora.phone.last';
export const loadLast = async (): Promise<Last | null> => {
  try {
    const l = JSON.parse((await AsyncStorage.getItem(LAST)) || 'null') as Last | null;
    return l && l.as && l.name ? l : null;
  } catch {
    return null;
  }
};
export const forgetLast = () => AsyncStorage.removeItem(LAST).catch(() => {});
const keepLast = (p: Profile, as: string) => AsyncStorage.setItem(LAST, JSON.stringify({as, name: p.name, avatar: p.avatar, color: p.color})).catch(() => {});

// Somebody pressed another face in You: the wall opens at that one's password.
let nextFace: string | null = null;
export const setNextFace = (id: string | null) => {
  nextFace = id;
};
export const takeNextFace = () => {
  const id = nextFace;
  nextFace = null;
  return id;
};

/** What a sign-in hands over, once. The lock of children mode follows who signed in: a grown-up's sign-in
 *  answers for a lock left from before; a child's locks this phone to that child. */
export function useFinish(onSignedIn: OnSignedIn) {
  const done = useRef(false);
  return useCallback(
    (r: Partial<SigninResult>, typed: string | null = null) => {
      if (done.current || !r.profile?.id || !r.profileToken || !r.session) return false;
      done.current = true;
      const {id, kids} = r.profile;
      if (kids && typeof kids.maxAge === 'number') saveKidsLock({id, maxAge: kids.maxAge});
      else loadKidsLock().then(l => l && clearKidsLock());
      pushRecentProfile(id);
      const as = r.user?.username || r.user?.email;
      if (as && getAuthMode() === 'closed') keepLast(r.profile, as);
      setupFor = r.passwordSetup ? id : null;
      onSignedIn(id, r.profileToken, r.session, r.mustReset ? {mustReset: true, typed} : undefined);
      return true;
    },
    [onSignedIn],
  );
}
