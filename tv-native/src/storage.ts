// Thin AsyncStorage wrapper for the few things the TV app must remember across
// launches: which server to talk to, and which profile (+ its unlock token)
// was last used. Tokens live in server RAM only, so a stale one just means the
// profile gate re-appears — never a hard error.
import AsyncStorage from '@react-native-async-storage/async-storage';
import type {SkipRun} from './playback/skipRules';
import {MatchFrameRate, PERSON_KEYS, PersonPrefs, PersonRecord, readRecord, SubLang, Surround, VoiceLangPref} from './personPrefs';
import {SubStyle, SUB_STYLE_DEFAULTS} from './subStyle';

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
export const saveKidsLock = (lock: KidsLock) =>
  AsyncStorage.setItem(KEYS.kidsLock, JSON.stringify(lock)).catch(() => {});
export const clearKidsLock = () => AsyncStorage.removeItem(KEYS.kidsLock).catch(() => {});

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
  const [serverUrl, profileId, token, session] = await Promise.all([
    AsyncStorage.getItem(KEYS.serverUrl),
    AsyncStorage.getItem(KEYS.profileId),
    AsyncStorage.getItem(KEYS.token),
    AsyncStorage.getItem(KEYS.session),
  ]);
  return {serverUrl, profileId, token, session: session || null};
}

export const saveAuthSession = (sid: string | null) =>
  sid ? AsyncStorage.setItem(KEYS.session, sid) : AsyncStorage.removeItem(KEYS.session);

export const saveServerUrl = (url: string) =>
  AsyncStorage.setItem(KEYS.serverUrl, url);

export async function saveProfile(profileId: string, token: string | null) {
  await Promise.all([
    AsyncStorage.setItem(KEYS.profileId, profileId),
    AsyncStorage.setItem(KEYS.token, token || ''),
  ]);
}

// Forget the chosen profile (e.g. "switch profile") but keep the server URL.
export async function clearProfile() {
  await Promise.all([
    AsyncStorage.removeItem(KEYS.profileId),
    AsyncStorage.removeItem(KEYS.token),
  ]);
}

// ---------------------------------------------------------------- preferences
// The site keeps these in localStorage via `playerPrefs`; here they go through
// AsyncStorage. Same keys and same defaults so the two clients agree on what
// "on" means, and so the Settings screen can be a straight port.
//
// TWO HOMES (personPrefs.ts has the table): the choices that follow the
// PERSON — autoplayNext, subsDefault, subLang, usageStats, smartDownloads,
// smartCleanup — live on their profile and are laid over this object while
// that profile is active (setPersonOverlay); everything else here belongs to
// this box. `loadPrefs()` answers the two together, so a reader does not care
// which is which; a WRITER of a person-level key goes through personSync.ts
// (setPersonPref), never through savePrefs.
export type Prefs = {
  autoplayNext: boolean;
  subsDefault: boolean;
  subLang: SubLang;
  // The language voice search listens in (person-level: voiceLogic.ts).
  voiceLang: VoiceLangPref;
  // Smart downloads and their tidy-up (server: media/smartdl.js, smartclean.js)
  // — profile switches the TV could not reach before.
  smartDownloads: boolean;
  smartCleanup: boolean;
  // NO LONGER USED (2026-10-19): this box's subtitle size and plate, before
  // the subtitle look followed the person (subSize … subPos below). Kept only
  // so the one-time move (personPrefs.ts seedFromBox / upgradeRecord) can
  // read what this box had chosen.
  cueSize: 'S' | 'M' | 'L';
  cueBackground: boolean;
  // [player-options] the PERSON's (personPrefs.ts): the sound and the look of
  // subtitles — laid over this object while their profile is active.
  nightMode: boolean;
  dialogueBoost: boolean;
  skipIntros: boolean;
  skipShows: string[];
  subSize: SubStyle['subSize'];
  subColor: SubStyle['subColor'];
  subBg: SubStyle['subBg'];
  subOpacity: SubStyle['subOpacity'];
  subWeight: SubStyle['subWeight'];
  subPos: SubStyle['subPos'];
  // The subtitle track the viewer last picked BY HAND, remembered so the next
  // episode comes up the same way. Not a setting anyone edits — it is written by
  // the player's subtitle menu and read by its auto-pick.
  //
  // Two fields because a track has to be matched across files that do not share
  // ids: `lastSubLang` is the language code, which is what actually carries over
  // ("Hebrew" on episode 1 should find the Hebrew track on episode 2 even though
  // it is a different upload), and `lastSubLabel` is the fallback for tracks
  // whose lang is empty, which is common on side-loaded files.
  //
  // `null` means "off": someone who turns subtitles off for an episode means it
  // for the next one too, and that has to be distinguishable from "never chose".
  lastSubLang: string | null;
  lastSubLabel: string | null;
  // Trailers on Home's billboard after a title has held still a few seconds.
  heroTrailers: boolean;
  // Usage stats to the server's Analytics tab (never anything typed).
  usageStats: boolean;
  // A TV notification when one of this profile's downloads (asked for, or
  // fetched by a follow / smart download) lands. The native side keeps its own
  // copy (DownloadNotices.kt) for the background job, which has no JS.
  downloadNotices: boolean;
  // "Tell me when it's ready" — the PERSON's (personPrefs.ts), the box's copy
  readyNotice: boolean;
  // Whether lastSub* has ever been written. Without this, `null` for "the viewer
  // chose off" is indistinguishable from `null` for "fresh install", and a fresh
  // install would come up with subtitles off — the opposite of subsDefault.
  lastSubSet: boolean;
  // WHICH PROFILE made that pick. These prefs are the TV's, not a profile's,
  // so without this one person's "off" was everyone's. The player uses it to
  // decide whether the TV's memory speaks for the profile that is watching;
  // when it does not, the profile's own remembered pick (server `subPick`,
  // shared with the site) is tried first. null = written by a build before
  // this field existed: treated as anyone's, which is what it always was.
  lastSubProfile: string | null;
  // ---- picture and sound (TV round 2026-10-19), both person-level ----
  // The screen switches to the film's frame rate while it plays (av.ts).
  matchFrameRate: MatchFrameRate;
  // Dolby / DTS sound to the TV or soundbar as it is, or always stereo.
  surround: Surround;
};

export const PREFS_DEFAULTS: Prefs = {
  autoplayNext: true,
  subsDefault: true,
  subLang: 'any',
  voiceLang: 'auto',
  smartDownloads: true,
  smartCleanup: true,
  cueSize: 'M',
  cueBackground: true,
  nightMode: false,
  dialogueBoost: false,
  skipIntros: false,
  skipShows: [],
  ...SUB_STYLE_DEFAULTS,
  lastSubLang: null,
  lastSubLabel: null,
  lastSubSet: false,
  lastSubProfile: null,
  heroTrailers: true,
  usageStats: true,
  downloadNotices: true,
  readyNotice: true,
  matchFrameRate: 'auto',
  surround: 'auto',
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

export async function savePrefs(p: Prefs) {
  try {
    let next = p;
    if (person) {
      // person-level fields are not this function's to write: the box keeps
      // what it held (see loadBoxPrefs)
      const box = await loadBoxPrefs();
      next = {...p};
      for (const k of PERSON_KEYS) (next as Record<string, unknown>)[k] = box[k];
    }
    await AsyncStorage.setItem(PREFS_KEY, JSON.stringify(next));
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
// The presses on Skip intro, for "Always skip for this show?" (playback/skipRules.ts).
export const loadSkipRun = (profileId: string) => readJson<Partial<SkipRun> | null>(`aurora.skips.${profileId}`, null);
export const saveSkipRun = (profileId: string, run: SkipRun) => writeJson(`aurora.skips.${profileId}`, run);
// The titles "How was it?" was asked about: once each, ever. True the first time.
export async function firstAsk(profileId: string, title: string): Promise<boolean> {
  const key = `aurora.asked.${profileId}`;
  const got = await readJson<unknown>(key, []);
  const list = Array.isArray(got) ? (got as string[]) : [];
  if (list.includes(title)) return false;
  writeJson(key, [title, ...list].slice(0, 400));
  return true;
}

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
