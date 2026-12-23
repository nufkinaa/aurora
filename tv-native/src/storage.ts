// Thin AsyncStorage wrapper for the few things the TV app must remember across
// launches: which server to talk to, and which profile (+ its unlock token)
// was last used. Tokens live in server RAM only, so a stale one just means the
// profile gate re-appears — never a hard error.
import AsyncStorage from '@react-native-async-storage/async-storage';
import {PERSON_DEFAULTS, PERSON_KEYS, PersonPrefs, PersonRecord, readRecord} from './personPrefs';
import type {SkipRun} from './playback/skipRules';

const KEYS = {
  serverUrl: 'aurora.serverUrl',
  profileId: 'aurora.profileId',
  token: 'aurora.token',
  session: 'aurora.session', // signed-in session id (prompt 10) — X-Session
  recentProfiles: 'aurora.recentProfiles',
  kidsLock: 'aurora.kidsLock', // the kids profile this TV is in / was last left in
} as const;

// THE FORCED RESET, remembered: the profile a sign-in said must pick a new
// password. Written when the server says so, removed when the new password
// is saved or the TV signs out — so closing the app is not a way round the
// "pick a new password" screen (App.tsx shows it again at the next launch).
const MUST_RESET_KEY = 'aurora.mustReset';
export const loadMustReset = () => AsyncStorage.getItem(MUST_RESET_KEY).catch(() => null);
export const saveMustReset = (profileId: string | null) =>
  (profileId ? AsyncStorage.setItem(MUST_RESET_KEY, profileId) : AsyncStorage.removeItem(MUST_RESET_KEY)).catch(() => {});

// THE KIDS LOCK. Entering a kids profile writes it; it is what makes the
// profile wall ask for the household PIN before any OTHER profile opens — and
// it outlives "Switch profile", an app restart and a server restart (which
// drops the TV back to the wall by itself), because it is on the device.
// Only the PIN, checked by the server, takes it off (ProfileGate.tsx).
export type KidsLock = {id: string; maxAge: number};

export async function loadKidsLock(): Promise<KidsLock | null> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.kidsLock);
    const v = raw ? JSON.parse(raw) : null;
    return v && typeof v.id === 'string' && typeof v.maxAge === 'number' ? {id: v.id, maxAge: v.maxAge} : null;
  } catch {
    return null;
  }
}
const lockSubs = new Set<(lock: KidsLock | null) => void>();
export const onKidsLock = (fn: (lock: KidsLock | null) => void) => {
  lockSubs.add(fn);
  return () => void lockSubs.delete(fn);
};
export const saveKidsLock = (lock: KidsLock) => {
  lockSubs.forEach(fn => fn(lock));
  return AsyncStorage.setItem(KEYS.kidsLock, JSON.stringify(lock)).catch(() => {});
};
export const clearKidsLock = () => {
  lockSubs.forEach(fn => fn(null));
  return AsyncStorage.removeItem(KEYS.kidsLock).catch(() => {});
};

// Which profiles THIS TV has actually been used with, most recent first. A
// household can have 50+ profiles and a remote can only step one tile at a time,
// so the gate puts this device's own profiles first (same fix as the web app).
const RECENT_MAX = 8;

export async function loadRecentProfiles(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.recentProfiles);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter(x => typeof x === 'string') : [];
  } catch {
    return []; // a corrupt entry must never block the picker
  }
}

export async function pushRecentProfile(profileId: string) {
  try {
    const list = await loadRecentProfiles();
    const next = [profileId, ...list.filter(id => id !== profileId)].slice(0, RECENT_MAX);
    await AsyncStorage.setItem(KEYS.recentProfiles, JSON.stringify(next));
  } catch {
    // Ordering is a convenience; never fail a profile switch over it.
  }
}

export type Session = {
  serverUrl: string | null;
  profileId: string | null;
  token: string | null;
  // The sign-in session id (opaque 64-hex). Unlike the unlock token it
  // SURVIVES server restarts (the server stores its hash on disk), so it is
  // the thing that keeps a TV signed in across weeks.
  session: string | null;
};

export async function loadSession(): Promise<Session> {
  const read = (key: string) => AsyncStorage.getItem(key).catch(() => null);
  const [serverUrl, profileId, token, session] = await Promise.all([
    read(KEYS.serverUrl),
    read(KEYS.profileId),
    read(KEYS.token),
    read(KEYS.session),
  ]);
  return {serverUrl, profileId, token, session: session || null};
}

// What the server said about itself when it was last found (api.ts saidBy): the next start draws Home and
// asks its first questions on the strength of it, while the ping is out (AppRoot.tsx).
const SAID_KEY = 'aurora.serverSaid';
export type ServerSaid = {url: string; authMode: string | null; imgBlur: boolean; hosts: string[]};
export async function loadSaid(): Promise<ServerSaid | null> {
  try {
    const v = JSON.parse((await AsyncStorage.getItem(SAID_KEY)) || 'null');
    return v && typeof v.url === 'string' && Array.isArray(v.hosts) ? v : null;
  } catch {
    return null;
  }
}
export const saveSaid = (said: ServerSaid) => AsyncStorage.setItem(SAID_KEY, JSON.stringify(said)).catch(() => {});

// A box with no room left refuses every write ("database or disk is full"). What could not be written down is
// asked for again at the next start; it never keeps anybody out of this one.
const put = (key: string, value: string | null) =>
  (value === null ? AsyncStorage.removeItem(key) : AsyncStorage.setItem(key, value)).catch(() => {});

export const saveAuthSession = (sid: string | null) => put(KEYS.session, sid || null);

export const saveServerUrl = (url: string) => put(KEYS.serverUrl, url);

export async function saveProfile(profileId: string, token: string | null) {
  await Promise.all([put(KEYS.profileId, profileId), put(KEYS.token, token || '')]);
}

// Forget the chosen profile (e.g. "switch profile") but keep the server URL.
export async function clearProfile() {
  await Promise.all([put(KEYS.profileId, null), put(KEYS.token, null)]);
}

// A SIGN-IN IS WORTH SOMETHING AT THE SERVER THAT GAVE IT, and is told to no other. The app knows two
// (api.ts SERVER_CANDIDATES): what the one it leaves had given is kept here, for the day that one answers
// again. (It used to be shown to the other, was refused, and forgotten: a server that restarted as the TV was
// switched on cost everybody their sign-in.)
const SIGN_INS_KEY = 'aurora.signIns';
type SignIn = Pick<Session, 'profileId' | 'token' | 'session'>;
export async function changeServer(from: Session, to: string): Promise<SignIn> {
  const [raw, lock] = await Promise.all([AsyncStorage.getItem(SIGN_INS_KEY).catch(() => null), loadKidsLock()]);
  let kept: Record<string, SignIn> = {};
  try {
    kept = JSON.parse(raw || '{}') || {};
  } catch {}
  const {[to]: there, ...rest} = kept;
  const {serverUrl, profileId, token, session} = from;
  if (serverUrl && (profileId || session)) rest[serverUrl] = {profileId, token, session};
  // (a TV that is locked to a child goes to nobody else without the passcode)
  const now = there && (!lock || lock.id === there.profileId) ? there : {profileId: null, token: null, session: null};
  const put = (key: string, value: string | null) => (value ? AsyncStorage.setItem(key, value) : AsyncStorage.removeItem(key)).catch(() => {});
  await put(SIGN_INS_KEY, JSON.stringify(rest));
  await Promise.all([put(KEYS.profileId, now.profileId), put(KEYS.token, now.token), put(KEYS.session, now.session)]);
  return now;
}
/** Somebody left this TV by hand: they are signed in nowhere on it. */
export const forgetSignIns = () => AsyncStorage.removeItem(SIGN_INS_KEY).catch(() => {});

// ---------------------------------------------------------------- preferences
// Two homes. What follows the person (personPrefs.ts) lives on their profile and is laid over the rest
// while that profile is active; the keys below belong to this box. loadPrefs() answers both together, so
// a reader does not care which is which. A person's key is written through personSync.ts setPersonPref,
// never through savePrefs.
export type Prefs = PersonPrefs & {
  // The subtitle look this box kept before it followed the person: read once per person, never written.
  cueSize: 'S' | 'M' | 'L';
  cueBackground: boolean;
  // The subtitle track last picked by hand, so the next episode comes up the same way. Matched across files
  // that share no ids: by language, by label where a track has no language. null means "off", which is not
  // "never chose": lastSubSet says whether anything was ever picked, lastSubProfile who picked it (the
  // player lets this box's memory speak for nobody else).
  lastSubLang: string | null;
  lastSubLabel: string | null;
  lastSubSet: boolean;
  lastSubProfile: string | null;
  // A notice from this box when one of this person's downloads lands. The native side keeps its own copy
  // (DownloadNotices.kt) for the background job, which has no JS.
  downloadNotices: boolean;
};

export const PREFS_DEFAULTS: Prefs = {
  ...PERSON_DEFAULTS,
  cueSize: 'M',
  cueBackground: true,
  lastSubLang: null,
  lastSubLabel: null,
  lastSubSet: false,
  lastSubProfile: null,
  downloadNotices: true,
};

const PREFS_KEY = 'aurora.prefs';

/** What is stored on THIS BOX, as it is: the device-level settings, and — in
 *  the person-level fields — whatever the box held before settings followed
 *  the person (what the one-time move reads; never written again while a
 *  profile is active). */
export async function loadBoxPrefs(): Promise<Prefs> {
  try {
    const raw = await AsyncStorage.getItem(PREFS_KEY);
    // Spread over the defaults so a stored blob written by an older build (or a
    // partially-written one) can never leave a field undefined.
    return raw ? {...PREFS_DEFAULTS, ...JSON.parse(raw)} : {...PREFS_DEFAULTS};
  } catch {
    return {...PREFS_DEFAULTS};
  }
}

// The active person's own choices, laid over the box's (personSync.ts sets
// and clears this). `ready` is the read of what the box remembers of them —
// storage only, never the network — so a screen that asks in the same instant
// a profile is entered waits those few milliseconds instead of reading the
// last person's values.
let person: PersonPrefs | null = null;
let personReady: Promise<unknown> = Promise.resolve();
export const setPersonOverlay = (values: PersonPrefs | null, ready?: Promise<unknown>) => {
  person = values;
  if (ready) personReady = ready.catch(() => {});
  else if (!values) personReady = Promise.resolve();
};

export async function loadPrefs(): Promise<Prefs> {
  await personReady;
  const box = await loadBoxPrefs();
  return person ? {...box, ...person} : box;
}

/** What this box keeps for itself, over what is stored: the caller's copy of the rest may be an hour old. */
export async function savePrefs(p: Partial<Prefs>) {
  // (the person's are not this function's to write: the box keeps what it held, see loadBoxPrefs)
  const own = Object.fromEntries(Object.entries(p).filter(([k]) => !(PERSON_KEYS as string[]).includes(k)));
  try {
    await AsyncStorage.setItem(PREFS_KEY, JSON.stringify({...(await loadBoxPrefs()), ...own}));
  } catch {}
}

// What this box remembers of ONE person's settings (personPrefs.ts
// PersonRecord): there so the TV comes up right with no server, and so a
// change made while it was unreachable is delivered later. null = this person
// has never been seen on this box (the one-time move has not happened).
const personKey = (profileId: string) => `aurora.person.${profileId}`;
export async function loadPersonRecord(profileId: string): Promise<PersonRecord | null> {
  try {
    const raw = await AsyncStorage.getItem(personKey(profileId));
    return raw ? readRecord(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}
export const savePersonRecord = (profileId: string, rec: PersonRecord) =>
  AsyncStorage.setItem(personKey(profileId), JSON.stringify(rec)).catch(() => {});

// ---- small remembered facts ----
// The release whose "New" page this TV has opened (the nav dot goes out).
const NEW_SEEN_KEY = 'aurora.newSeen';
export const loadNewSeen = () => AsyncStorage.getItem(NEW_SEEN_KEY).catch(() => null);
export const saveNewSeen = (v: string) => AsyncStorage.setItem(NEW_SEEN_KEY, v).catch(() => {});

// ---- what the player remembers of a person on this TV ----
const readJson = async <T>(key: string, none: T): Promise<T> => {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : none;
  } catch {
    return none;
  }
};
const writeJson = (key: string, value: unknown) => AsyncStorage.setItem(key, JSON.stringify(value)).catch(() => {});
// Found intros said to be wrong on this device (parts/skips.ts introKeys).
const INTRO_IGNORE_KEY = 'aurora.introIgnore';
export const loadIgnoredIntros = async (): Promise<string[]> => {
  const list = await readJson<string[]>(INTRO_IGNORE_KEY, []);
  return Array.isArray(list) ? list : [];
};
export const ignoreIntro = async (key: string) => writeJson(INTRO_IGNORE_KEY, [key, ...(await loadIgnoredIntros()).filter(k => k !== key)].slice(0, 500));

// The presses on Skip intro, for "Always skip for this show?" (playback/skipRules.ts).
export const loadSkipRun = (profileId: string) => readJson<Partial<SkipRun> | null>(`aurora.skips.${profileId}`, null);
export const saveSkipRun = (profileId: string, run: SkipRun) => writeJson(`aurora.skips.${profileId}`, run);

// ---------- [phone-remote] this TV as a device the phone can control (remote/identity.ts) ----------
// The id is made once and kept for as long as the app is installed (the
// server knows the TV by it: [A-Za-z0-9_-]{8,48}); the name is the one the
// household gave it ("Living room TV") — the box's, never a profile's.
const REMOTE_ID_KEY = 'aurora.remote.deviceId';
const REMOTE_NAME_KEY = 'aurora.remote.name';
export async function loadRemoteDevice(): Promise<{id: string | null; name: string | null}> {
  try {
    const [id, name] = await Promise.all([AsyncStorage.getItem(REMOTE_ID_KEY), AsyncStorage.getItem(REMOTE_NAME_KEY)]);
    return {id: id || null, name: name || null};
  } catch {
    return {id: null, name: null};
  }
}
export const saveRemoteDeviceId = (id: string) => AsyncStorage.setItem(REMOTE_ID_KEY, id).catch(() => {});
export const saveRemoteName = (name: string) => AsyncStorage.setItem(REMOTE_NAME_KEY, name).catch(() => {});
// ---------- [/phone-remote] ----------
