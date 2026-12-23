// "What do we watch tonight?" on the TV and the phone app — the talking half:
// the routes (src/routes/group.js, every one acting as the active profile and
// guarded like its own data) and the live part: the socket says
// `group_update { code, rev }` when the session changed and this asks again;
// a slow poll stands in when the socket is down. The words and rules are
// groupPick.ts; the screens draw.
import AsyncStorage from '@react-native-async-storage/async-storage';
import {AppState} from 'react-native';
import {apiPost, apiRequest, getActiveProfile, getToken} from './api';
import {appId} from './formFactor';
import {isOpen, onMessage, onSocketOpen, send} from './realtime';
import {GroupCard, GroupOptions, GroupRole, GroupSearchHit, GroupSession, GroupSettings, GroupVerdict, newer} from './groupPick';

// This device's id in a session: the server knows a member by person +
// device, so the app coming back (or the socket dropping) takes the same place.
// It is decided ONCE, and every group call waits for that: a join from a QR /
// aurora-phone://group/CODE link right after a cold start used to go out with
// the temporary id while the stored one was still being read, and the next
// call with the stored one (403 "You are not in this session", or a second
// seat on every cold start). The stored id wins when the read answers; if
// storage takes longer than READ_MS, the temporary id is kept for good and
// stored, so no call ever sees the id change.
const DEVICE_KEY = 'aurora.group.device';
const READ_MS = 3000;
let deviceId = `${appId()}${Math.random().toString(36).slice(2, 12)}`;
const deviceReady: Promise<string> = new Promise(resolve => {
  let decided = false;
  const decide = (id: string, store: boolean) => {
    if (decided) return;
    decided = true;
    deviceId = id;
    if (store) AsyncStorage.setItem(DEVICE_KEY, id).catch(() => {});
    resolve(id);
  };
  const slow = setTimeout(() => decide(deviceId, true), READ_MS);
  AsyncStorage.getItem(DEVICE_KEY)
    .then(v => {
      clearTimeout(slow);
      if (v && /^[\w-]{6,40}$/.test(v)) decide(v, false);
      else decide(deviceId, true);
    })
    .catch(() => {
      clearTimeout(slow);
      decide(deviceId, false);
    });
});
/** This device's id once it is decided (what every group call sends). */
export const groupDeviceReady = (): Promise<string> => deviceReady;
export const groupDevice = () => deviceId;

const me = (): string => {
  const id = getActiveProfile();
  if (!id) throw new Error('No profile');
  return id;
};
const base = (code?: string) => `/api/profiles/${encodeURIComponent(me())}/group${code ? `/${encodeURIComponent(code)}` : ''}`;
type S = {session: GroupSession};

export const groupApi = {
  options: () => apiRequest<GroupOptions>(`${base()}/options`),
  create: async (settings: Partial<GroupSettings>, role: GroupRole) =>
    apiPost<S>(base(), {settings, role, device: await deviceReady, app: appId()}),
  join: async (code: string, role: GroupRole = 'voter') => apiPost<S>(`${base()}/join`, {code, role, device: await deviceReady, app: appId()}),
  get: async (code: string) => apiRequest<S>(`${base(code)}?device=${encodeURIComponent(await deviceReady)}`),
  settings: async (code: string, settings: Partial<GroupSettings>) => apiPost<S>(`${base(code)}/settings`, {device: await deviceReady, settings}),
  role: async (code: string, role: GroupRole) => apiPost<S>(`${base(code)}/role`, {device: await deviceReady, role}),
  start: async (code: string) => apiPost<S>(`${base(code)}/start`, {device: await deviceReady}),
  vote: async (code: string, key: string, verdict: GroupVerdict | null) =>
    apiPost<{ok: boolean; answered: number; of: number}>(`${base(code)}/vote`, {device: await deviceReady, key, verdict}),
  search: async (code: string, q: string) =>
    apiRequest<{results: GroupSearchHit[]}>(`${base(code)}/search?q=${encodeURIComponent(q)}&device=${encodeURIComponent(await deviceReady)}`),
  add: async (code: string, title: Pick<GroupSearchHit, 'id' | 'imdbId' | 'type' | 'title' | 'year' | 'poster'>) =>
    apiPost<{ok: boolean; key: string; already?: boolean}>(`${base(code)}/add`, {device: await deviceReady, title}),
  finish: async (code: string) => apiPost<S>(`${base(code)}/finish`, {device: await deviceReady}),
  extend: async (code: string) => apiPost<S>(`${base(code)}/extend`, {device: await deviceReady}),
  pick: async (code: string, index: number) => apiPost<S>(`${base(code)}/pick`, {device: await deviceReady, index}),
  again: async (code: string) => apiPost<S>(`${base(code)}/again`, {device: await deviceReady}),
  choose: async (code: string, key: string) => apiPost<S>(`${base(code)}/choose`, {device: await deviceReady, key}),
  // "Let Aurora pick": the vibes, this seat's vibe, ask now / something else
  ai: async (code: string) => apiPost<S>(`${base(code)}/ai`, {device: await deviceReady}),
  vibe: async (code: string, moods: string[], text = '') => apiPost<S>(`${base(code)}/vibe`, {device: await deviceReady, moods, text}),
  ask: async (code: string) => apiPost<S>(`${base(code)}/ask`, {device: await deviceReady}),
  leave: async (code: string) => apiPost<{ok: boolean}>(`${base(code)}/leave`, {device: await deviceReady}),
  end: async (code: string) => apiPost<{ok: boolean}>(`${base(code)}/end`, {device: await deviceReady}),
};

// ---------- following a session live ----------
// onSession gets every newer copy (never an older one); onLost when the
// server no longer knows the session (404) or this device is not in it (403).
export type GroupFollow = {
  stop: () => void;
  refresh: () => void; // ask now
  told: (key: string, verdict: GroupVerdict | null) => void; // an answer was taken: the socket has said so already, without one ask
  take: (s: GroupSession) => void; // an answer an action already brought back
  receivedAt: () => number; // Date.now() when the copy on screen arrived (for the countdown)
};
const POLL_MS = 4000; // with the socket down: often enough for a room
const POLL_LIVE_MS = 15000; // with it up: only a safety net
const UNSAID_MS = 1000; // an answer was taken, and no word of it came

export const followGroup = (
  code: string,
  onSession: (s: GroupSession) => void,
  onLost: (why: {status: number; message: string}) => void,
): GroupFollow => {
  let stopped = false;
  let had: GroupSession | null = null;
  let at = Date.now();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight = false;
  let again = false;
  let taken: {key: string; verdict: GroupVerdict | null} | null = null; // since the room was last asked for
  const take = (s: GroupSession) => {
    // (the copy that is on screen, asked for once more: nothing to draw)
    if (stopped || !newer(had, s) || s.rev === had?.rev) return;
    had = s;
    at = Date.now();
    onSession(s);
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    if (stopped) return;
    const done = had && (had.phase === 'ended' || had.phase === 'chosen');
    const unsaid = taken && had && (had.mine[taken.key] || null) !== taken.verdict;
    timer = setTimeout(ask, unsaid ? UNSAID_MS : done ? 30000 : isOpen() ? POLL_LIVE_MS : POLL_MS);
  };
  const ask = () => {
    if (stopped) return;
    if (inFlight) {
      again = true;
      return;
    }
    inFlight = true;
    taken = null;
    groupApi
      .get(code)
      .then(r => take(r.session))
      .catch((e: {status?: number; message?: string}) => {
        if (stopped || (e?.status !== 404 && e?.status !== 403)) return;
        stop(); // (it does not come back: nobody asks for it any more)
        onLost({status: e.status, message: e.message || ''});
      })
      .finally(() => {
        inFlight = false;
        if (again) {
          again = false;
          ask();
        } else schedule();
      });
  };
  const watch = () => {
    deviceReady.then(device => {
      if (stopped) return;
      try {
        send({type: 'group_watch', code, device, profileId: getActiveProfile(), token: getToken() || undefined});
      } catch {}
    });
  };
  const offUpdate = onMessage('group_update', d => {
    if (String(d.code || '') !== code) return;
    if (had && Number(d.rev) <= had.rev) return;
    ask();
  });
  const offOpen = onSocketOpen(() => {
    watch();
    ask();
  });
  const appSub = AppState.addEventListener('change', st => {
    if (st === 'active') ask();
  });
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (timer) clearTimeout(timer);
    offUpdate();
    offOpen();
    try {
      appSub.remove();
    } catch {}
    try {
      send({type: 'group_unwatch'});
    } catch {}
  };
  if (isOpen()) watch();
  ask();
  return {
    stop,
    refresh: ask,
    told: (key, verdict) => {
      if (!isOpen()) return ask();
      taken = {key, verdict};
      if (!inFlight) schedule();
    },
    take,
    receivedAt: () => at,
  };
};

/** How a pick plays: a library title plays now; a catalogue one opens its page. */
export const playTarget = (c: GroupCard): {kind: 'library'; id: string; type: 'movie' | 'show'} | {kind: 'discover'; imdbId: string; type: 'movie' | 'show'} | null =>
  c.id ? {kind: 'library', id: c.id, type: c.type} : c.imdbId ? {kind: 'discover', imdbId: c.imdbId, type: c.type} : null;
