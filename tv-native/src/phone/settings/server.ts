// What Settings, Account and Devices ask the server for: who you are, how you get in, where you are signed
// in. A changed password ends every sign-in it opened, this phone's with it: `stayIn` keeps this one.
import {useCallback, useEffect, useState} from 'react';
import {useFocusEffect} from '@react-navigation/native';
import {api, apiOwnHeaders, apiPost, ApiError, apiRequest, getBaseUrl, getSession, Profile, setSession, setToken, SigninUser} from '../../api';
import {WORDS} from '../../authFlow';
import {loadMe, patchMe} from '../../navSection';
import {registerProfileCache} from '../../profileScope';
import {saveAuthSession, saveProfile} from '../../storage';
import {showToast} from '../../toast';
import {forgetLast} from '../auth/state';
import {phoneNative} from '../native';
import {resetTabs} from '../tabs';
import {photoAnswer, SessionRow} from './rules';

const of = (id: string, rest = '') => `/api/profiles/${encodeURIComponent(id)}${rest}`;
export const offline = (e: unknown) => e instanceof ApiError && !e.status;
/** The server's own words when it has some. */
export const said = (e: unknown, words = "Couldn't save that. Try again.") =>
  offline(e) ? WORDS.offline : e instanceof ApiError && e.message && !/^\d{3} \//.test(e.message) ? e.message : words;

// ---- who is signed in ----
let known: SigninUser | null | undefined;
registerProfileCache('phone/settings-user', () => {
  known = undefined;
});
/** The sign-in this phone holds, if it is this profile's: its username, its email, its Google. Null: there
 *  is none. Undefined: not known, and `waiting` as long as the server is asked. */
export function useUser(profileId: string) {
  const [user, setUser] = useState(known);
  const [waiting, setWaiting] = useState(known === undefined && !!getSession());
  const ask = useCallback(async () => {
    if (!getSession()) return setUser((known = null));
    const u = (await api.me().catch(() => null))?.user;
    if (u !== undefined) setUser((known = u && u.profileId === profileId ? u : null));
    setWaiting(false);
  }, [profileId]);
  useFocusEffect(useCallback(() => void ask(), [ask]));
  return {user, waiting, ask};
}
/** This profile as the server has it now, each time the page is in front. */
export const useFreshMe = (profileId: string) => useFocusEffect(useCallback(() => void loadMe(profileId, 0), [profileId]));

export const saveFace = async (id: string, face: {name: string; avatar: string; color: string}, dropPhoto: boolean) => {
  const p = await apiRequest<Profile>(of(id), {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(face)});
  if (dropPhoto) await apiRequest(of(id, '/avatar-image'), {method: 'DELETE'});
  patchMe(id, {name: p.name, avatar: p.avatar, color: p.color, ...(dropPhoto ? {avatarImage: null} : {})});
};
/** Android's own picker, then straight to the server. Null: nothing was picked. */
export const pickPhoto = async (id: string): Promise<string | null> => {
  const text = await phoneNative.pickAndUploadPhoto(`${getBaseUrl()}${of(id, '/avatar-image')}`, apiOwnHeaders());
  if (text === null) return null;
  const got = photoAnswer(text);
  if (got) patchMe(id, {avatarImage: got});
  return got;
};
export const setEmail = (id: string, email: string) => apiPost(of(id, '/email'), {email});

// ---- the password ----
const stayIn = async (id: string, answer: {token?: string | null; session?: string | null}, typed: string) => {
  let {token, session} = answer;
  if (!token) {
    const again = await api.unlock(id, typed).catch(() => null);
    token = again?.token;
    session = session || again?.session;
  }
  if (token) {
    setToken(token);
    await saveProfile(id, token);
  } else showToast('Password changed. Choose your profile once more to carry on.');
  if (session) {
    setSession(session);
    await saveAuthSession(session);
  }
};
/** `old`: null when it was forgotten: the server knows this phone, and every other device is signed out
 *  (true: some were). */
export const changePassword = async (id: string, fresh: string, old: string | null) => {
  const r = old === null ? await api.changePassword(fresh, undefined, true) : await api.setPassword(id, fresh, old);
  patchMe(id, {hasPassword: true});
  await stayIn(id, r, fresh);
  return !!(r as {signedOutOthers?: number}).signedOutOthers;
};
export const removePassword = async (id: string, old: string) => {
  await api.setPassword(id, '', old);
  patchMe(id, {hasPassword: false});
};

// ---- leaving ----
export const signOut = async (switchProfile: () => void) => {
  await api.logout().catch(() => {});
  setSession(null);
  await saveAuthSession(null);
  await forgetLast();
  resetTabs();
  switchProfile();
};
export const deleteProfile = (id: string) => apiRequest(of(id), {method: 'DELETE'});

// ---- the devices signed in as you ----
export function useSessions(on: boolean) {
  const [rows, setRows] = useState<SessionRow[] | null | 'failed'>(null);
  useEffect(() => {
    let live = true;
    if (on)
      apiRequest<{sessions?: SessionRow[]}>('/api/auth/sessions')
        .then(r => live && setRows(r.sessions || []))
        .catch(() => live && setRows('failed'));
    return () => {
      live = false;
    };
  }, [on]);
  return [rows, setRows] as const;
}
export const endSessions = async (keys: string[]) => {
  for (const key of keys) await apiRequest(`/api/auth/sessions/${encodeURIComponent(key)}`, {method: 'DELETE'});
};
export const signOutElsewhere = async (id: string) => {
  const r = await apiPost<{token?: string}>(of(id, '/signout-everywhere'), {});
  if (!r.token) return;
  setToken(r.token);
  await saveProfile(id, r.token);
};

// ---- Google ----
/** After its code was typed at Google by somebody who is signed in here. */
export const linkGoogle = (pollId: string) => apiPost('/api/auth/google/link', {pollId});
