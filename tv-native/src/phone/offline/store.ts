// The copies on this phone, and those on their way. The server makes one (or hands over the file itself),
// then the phone's own saver (OfflineSaver.kt) brings it down in parts, in the background, and carries on
// after a dropped line. Each copy belongs to the profile that asked for it. Only a person removes one.
import AsyncStorage from '@react-native-async-storage/async-storage';
import {useEffect, useState} from 'react';
import {AppState, NativeModules, Platform} from 'react-native';
import {api, ApiError, artSrc, getActiveProfile, getBaseUrl, HeroItem, mediaHeaders, SaveDevice, WholeFile} from '../../api';
import {currentCapsId} from '../../av';
import {askWithDownload} from '../../homeScreen';
import {isOpen} from '../../realtime';
import {KidsLock, loadKidsLock, onKidsLock} from '../../storage';
import {showToast} from '../../toast';
import {PHONE_APP_VERSION} from '../../update';
import {knowHere} from './reach';
import {takesOf} from './chooseRules';
import {ACTIVE_STATES, copyName, defaultSound, fits, fromSaver, JobState, MOVING_STATES, OfflineQuality, Option, pickOption, resumeFrom, roomFor, sameLang, SaverStatus, SIZES, Sound} from './rules';
import {FINISHED_AT, STORAGE_DEFAULTS, StoragePrefs, Volume} from './storage';

type Native = {
  save(key: string, url: string, headers: Record<string, string>, name: string, title: string, wifiOnly: boolean): Promise<{key: string; file: string}>;
  pauseSave(key: string): Promise<boolean>;
  stopSave(key: string): Promise<boolean>;
  saves(keys: string[], files: string[]): Promise<SaverStatus[]>;
  fetchSmall(url: string, headers: Record<string, string>, name: string): Promise<string | null>;
  remove(path: string): Promise<boolean>;
  space(): Promise<{free: number}>;
  volumes(): Promise<Volume[]>;
  setVolume(path: string | null): Promise<string | null>;
};
const N = (NativeModules as {AuroraOffline?: Native}).AuroraOffline;

/** `file`: on this phone; until it is, `url` says where it comes from. */
type SavedSub = {label: string; lang?: string; file?: string; url?: string};
export type Saved = {
  id: string; // the library id of the film / episode
  profileId: string;
  title: string;
  showId?: string | null;
  showTitle?: string | null;
  season?: number | null;
  episode?: number | null;
  year?: number | null;
  cover?: string | null;
  /** its poster, on this phone too: without a line there is no other */
  coverFile?: string | null;
  duration: number;
  /** from what age it is, as the server said (null: nobody says) */
  age?: number | null;
  quality: string;
  /** the file's n-th sound this copy carries (0 = the first) */
  audio?: number;
  /** it is the film's own file, every sound of it inside */
  whole?: WholeFile | null;
  sizeBytes: number;
  file: string | null;
  /** what `file` is a copy of (its address and size): only that is carried on */
  from?: string | null;
  subs: SavedSub[];
  /** the saver's name for it */
  key?: string | null;
  state: JobState;
  pct: number;
  error?: string | null;
  waitingWifi?: boolean;
  made?: number; // 0..1: how much of the server's copy is made
  /** this one may use mobile data */
  mobile?: boolean;
  /** one of several that waits its turn: only its name is known, and the size it is wanted at */
  bare?: boolean;
  /** the language chosen for the first of several */
  speaks?: string | null;
  /** paused: 'user' waits for the person; 'offline' carries on by itself */
  why?: 'user' | 'offline' | null;
  speed?: number;
  eta?: number;
  at: number;
  savedAt?: number;
  position?: number; // where it was left, on this phone
  positionAt?: number; // when: the newer of this and the server's is where it begins
  finishedAt?: number | null;
  /** it came by itself: the next episode, or one that was waited for */
  kept?: 'next' | 'wish' | null;
};
type SaveItem = {
  id: string;
  title: string;
  showId?: string | null;
  showTitle?: string | null;
  season?: number | null;
  episode?: number | null;
  year?: number | null;
  cover?: string | null;
  duration?: number;
  subtitles?: {label: string; lang?: string; url?: string}[];
  /** the title's own language (the sound picked when the person's is not there) */
  originalLanguage?: string | null;
};
/** What a copy is made of, from a title of the server's. */
export const saveItemOf = (i: Omit<SaveItem, 'cover'> & {cover?: string | null; poster?: string | null}, o: Partial<SaveItem> = {}): SaveItem => ({
  id: i.id,
  title: i.title,
  showId: i.showId,
  showTitle: i.showTitle,
  season: i.season,
  episode: i.episode,
  year: i.year,
  cover: i.cover || i.poster,
  duration: i.duration,
  subtitles: i.subtitles,
  originalLanguage: i.originalLanguage,
  ...o,
});

const KEY = 'aurora.offline.v1';
const PREFS_KEY = 'aurora.offline.prefs';
const PROGRESS_KEY = 'aurora.offline.progress';

let items: Saved[] = [];
const subs = new Set<() => void>();
export type OfflinePrefs = {quality: OfflineQuality; wifiOnly: boolean} & StoragePrefs;
let prefs: OfflinePrefs = {quality: 'ask', wifiOnly: false, ...STORAGE_DEFAULTS};
let ticker: ReturnType<typeof setTimeout> | null = null;
let hevc: boolean | null = null;
let free = 0;
// the saves this run is driving (preparing on the server, or handed to the saver)
const driving = new Set<string>();
// taken off the page, held for Undo before the file goes
const removing = new Map<string, ReturnType<typeof setTimeout>>();
export const UNDO_MS = 6000;

const show = () => {
  for (const fn of [...subs]) fn();
};
const emit = () => {
  AsyncStorage.setItem(KEY, JSON.stringify(items)).catch(() => {});
  show();
};
const rk = (it: {id: string; profileId: string}) => `${it.profileId}|${it.id}`;
const put = (it: {id: string; profileId: string}, fields: Partial<Saved>) => {
  items = items.map(x => (rk(x) === rk(it) ? {...x, ...fields} : x));
  emit();
};
const getFor = (id: string, profileId: string) => items.find(x => x.id === id && x.profileId === profileId) || null;
const get = (id: string) => offlineForProfile(getActiveProfile()).find(x => x.id === id) || null;

// Children mode, also with no server to ask: of one's own copies, those that fit the age.
let child: KidsLock | null = null;
onKidsLock(lock => {
  child = lock;
  show();
});
const forChild = (x: Saved) => typeof x.age === 'number' && x.age <= child!.maxAge;

export const offlineRead = (async () => {
  try {
    const [raw, p, lock] = await Promise.all([AsyncStorage.getItem(KEY), AsyncStorage.getItem(PREFS_KEY), loadKidsLock()]);
    child = lock;
    const list = raw ? (JSON.parse(raw) as Saved[]) : [];
    items = Array.isArray(list) ? list : [];
    if (p) prefs = {...prefs, ...(JSON.parse(p) as Partial<OfflinePrefs>)};
  } catch {}
  show();
  if (prefs.volume) N?.setVolume(prefs.volume).catch(() => null);
  tick();
})();

export const offlineAvailable = () => !!N;
export const offlinePrefs = () => prefs;
const prefSubs = new Set<(p: OfflinePrefs) => void>();
export const setOfflinePrefs = (p: Partial<OfflinePrefs>) => {
  const was = prefs;
  prefs = {...prefs, ...p};
  if (p.keepNext && !was.keepNext) prefs.keepNextAt = Date.now();
  AsyncStorage.setItem(PREFS_KEY, JSON.stringify(prefs)).catch(() => {});
  if (p.volume !== undefined && p.volume !== was.volume) N?.setVolume(prefs.volume).catch(() => null);
  for (const fn of [...prefSubs]) fn(prefs);
};
export const onOfflinePrefs = (fn: (p: OfflinePrefs) => void) => {
  prefSubs.add(fn);
  return () => void prefSubs.delete(fn);
};
/** Where copies can go (the phone's own storage first, then an SD card), with their room. */
export const listVolumes = async (): Promise<Volume[]> => (await N?.volumes().catch(() => [])) || [];

/** One profile's copies on this phone. */
export const offlineForProfile = (profileId: string | null) =>
  items.filter(x => x.profileId === profileId && !removing.has(rk(x)) && (child?.id !== profileId || forChild(x)));
export const listOffline = () => offlineForProfile(getActiveProfile());
/** Everybody's, also those that are leaving; and to hear when anything about them changes. */
export const everyCopy = () => items;
export const onCopies = (fn: () => void) => {
  subs.add(fn);
  return () => void subs.delete(fn);
};
export const offlineFor = (id: string): Saved | null => get(id);
/** Is it on this phone: the film, the episode, some of the show? (What stands under "On this device" is: there it is asked before anybody is in.) */
knowHere((i: HeroItem) => 'eps' in i || listOffline().some(c => c.state === 'done' && (c.id === i.id || (!!c.showId && (c.showId === i.id || (c.showId === i.showId && i.episode == null))))));

const useCopies = (read: () => Saved[], of: string | null) => {
  const [l, setL] = useState(read);
  useEffect(() => {
    const fn = () => setL(read());
    subs.add(fn);
    fn();
    return () => void subs.delete(fn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [of]);
  return l;
};
export const useOffline = () => useCopies(listOffline, 'mine');
/** One profile's (before any profile is in, when there is no server). */
export const useOfflineOf = (profileId: string | null) => useCopies(() => offlineForProfile(profileId), profileId);
export function useOfflineUsage() {
  const done = useOffline().filter(x => x.state === 'done');
  const [room, setRoom] = useState(free);
  useEffect(() => {
    N?.space()
      .then(s => setRoom((free = s.free)))
      .catch(() => {});
  }, [done.length]);
  return {count: done.length, bytes: done.reduce((n, x) => n + (x.sizeBytes || 0), 0), free: room};
}
export const freeSpace = async () => (await N?.space().catch(() => null))?.free || 0;

// ---- what happens, for whoever says it (news.ts) or acts on it (wishes.ts) ----
type News = {kind: 'landed' | 'failed' | 'rests' | 'stopped'; it: Saved} | {kind: 'delivered'};
const newsSubs = new Set<(n: News) => void>();
const tell = (n: News) => {
  for (const fn of [...newsSubs]) fn(n);
};
export const onOfflineNews = (fn: (n: News) => void) => {
  newsSubs.add(fn);
  return () => void newsSubs.delete(fn);
};

// ---- the saver's side: where each stands ----
async function tick() {
  if (ticker) clearTimeout(ticker);
  ticker = null;
  if (!N) return;
  const moving = () => items.filter(x => x.key && (x.state === 'saving' || x.state === 'retrying' || x.state === 'queued') && driving.has(rk(x)));
  const now = moving();
  if (now.length) {
    try {
      for (const s of await N.saves(now.map(x => x.key!), now.map(x => x.file || ''))) {
        const it = now.find(x => x.key === s.key);
        if (it) await follow(it, s);
      }
    } catch {}
  }
  if (moving().length) ticker = setTimeout(tick, AppState.currentState === 'active' ? 1000 : 15000);
}
async function follow(it: Saved, s: SaverStatus) {
  const v = fromSaver(s);
  if (v.state === 'done' || (v.state === 'gone' && s.whole)) return finish(it);
  if (v.state === 'gone') return void driving.delete(rk(it));
  if (v.state === 'failed' || v.state === 'paused') {
    driving.delete(rk(it));
    put(it, v.state === 'failed' ? {state: 'failed', error: v.error, speed: 0} : {state: 'paused', why: v.why, pct: v.pct, speed: 0});
    if (v.state === 'failed') tell({kind: 'failed', it: {...it, error: v.error}});
    return;
  }
  if (Math.abs(v.pct - it.pct) > 0.002 || v.waitingWifi !== !!it.waitingWifi || v.state !== it.state || Math.abs((v.speed || 0) - (it.speed || 0)) > 50000)
    put(it, {state: v.state, pct: v.pct, waitingWifi: v.waitingWifi, speed: v.speed, eta: v.eta});
}
AppState.addEventListener('change', s => {
  if (s !== 'active') return;
  tick();
  flushOfflineProgress();
  carryOn();
});

const fileName = (it: Saved) => `${it.id}-${it.quality}${it.audio ? `-a${it.audio}` : ''}-${it.profileId.slice(0, 12)}`;
/** Its subtitles and its poster. One that did not come (the line went just then) keeps its address: carryOn asks again. */
async function extras(it: Saved): Promise<Pick<Saved, 'subs' | 'coverFile'>> {
  const small = (url: string, headers: Record<string, string>, name: string) => N!.fetchSmall(url, headers, name).catch(() => null);
  const subs: SavedSub[] = [];
  for (const [n, t] of it.subs.entries()) {
    const file = t.file || (t.url && (await small(t.url.startsWith('http') ? t.url : getBaseUrl() + t.url, mediaHeaders(), `${fileName(it)}-sub${n}.vtt`)));
    subs.push(file ? {label: t.label, lang: t.lang, file} : t);
  }
  const pic = it.coverFile ? null : artSrc(it.cover, 180).src;
  return {subs, coverFile: it.coverFile || (pic ? await small(pic.uri, pic.headers || {}, `${fileName(it)}-cover.jpg`) : null)};
}
const lacks = (it: Saved) => (!!it.cover && !it.coverFile) || it.subs.some(t => !t.file);
// (they take a moment: it stays under way until they are here, and lands once)
const landing = new Set<string>();
async function finish(it: Saved) {
  const k = rk(it);
  if (landing.has(k)) return;
  landing.add(k);
  const done: Partial<Saved> = {state: 'done', pct: 1, ...(await extras(it)), savedAt: Date.now(), waitingWifi: false, speed: 0, eta: 0, error: null, why: null};
  landing.delete(k);
  driving.delete(k);
  if (!getFor(it.id, it.profileId)) return; // (stopped meanwhile)
  put(it, done);
  tell({kind: 'landed', it: {...it, ...done}});
}

/** What this phone plays, for the server that makes the copy. */
export const phoneSays = async (): Promise<SaveDevice> => {
  if (hevc === null) {
    const av = (NativeModules as {AuroraAv?: {getCapabilities: () => Promise<{video?: Record<string, unknown>}>}}).AuroraAv;
    const video = (await av?.getCapabilities().catch(() => null))?.video;
    hevc = !!(video && (video.hevc || video.h265));
  }
  return {hevc, caps: currentCapsId()};
};
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

// ---- asking for one, or several ----
type SaveResult = 'started' | 'already' | 'stopped' | 'failed';
type Asked = {
  options: Option[];
  /** the size that is settled already; none: ask */
  size: OfflineQuality | null;
  /** to choose the language from; empty: it is not asked */
  sounds: Sound[];
  /** how many titles of this length the answer is for */
  times: number;
  /** the settled size did not fit: the room there is, and a size for this once */
  free?: number;
};
/** Asks what is still open (choose.tsx). Null: the person closed it. */
export type Chooser = (o: Asked) => Promise<{size: OfflineQuality; sound: number | null} | null>;
/** `quality`: nothing is asked, it comes at this size or the next one down. */
type SaveOpts = {quality?: string; kept?: 'next' | 'wish'};

// the languages the person listens to and reads (lifecycle.ts)
let languages: () => {heard?: string | null; read?: string | null} = () => ({});
export const setLanguages = (fn: typeof languages) => {
  languages = fn;
};

const lookAt = async (id: string) => {
  const r = await api.offlineOptions(id, await phoneSays());
  if (!r.options?.length) throw new Error('nothing to make of it');
  return {options: r.options as Option[], sounds: r.audio && r.audio.length > 1 ? r.audio : [], age: r.age ?? null};
};
/** What a size of this one comes to on this phone. */
export const takesHere = async (id: string, quality: OfflineQuality, secs: number) => takesOf((await lookAt(id)).options, quality, secs);
/** Asked only when the film also speaks the language they read in, and they never chose what they hear. */
const openSounds = (sounds: Sound[], at: number) => {
  const {heard, read} = languages();
  return !heard && read && !sameLang(sounds[at]?.language, read) && sounds.some(t => !t.commentary && sameLang(t.language, read)) ? sounds : [];
};
type Got = Awaited<ReturnType<typeof lookAt>>;
async function decide({options, sounds}: Got, item: Pick<SaveItem, 'originalLanguage'>, choose: Chooser, o: SaveOpts, times = 1) {
  const usual = defaultSound(sounds, languages().heard, item.originalLanguage);
  const wanted = (o.quality || prefs.quality) as OfflineQuality;
  const ask = {options, size: wanted === 'ask' ? null : wanted, sounds: o.quality || pickOption(options, wanted)?.whole ? [] : openSounds(sounds, usual), times};
  let said = ask.size && !ask.sounds.length ? {size: ask.size, sound: null} : await choose(ask);
  if (said && !o.quality) {
    // the size they always take does not fit here: once more, with the ones that do
    const free = await freeSpace();
    const {size, sound} = said;
    if (!fits(options, size, times, free)) {
      if (SIZES.some(s => fits(options, s.id, times, free))) {
        const smaller = await choose({...ask, size: null, sounds: [], free});
        said = smaller && {...smaller, sound};
      } else if (times === 1) throw new Error('no room');
    }
  }
  return said && {size: said.size, speaks: said.sound === null ? null : sounds[said.sound].language || null, ...copyAt({options}, said.size, said.sound ?? usual)};
}
/** The copy a size and a sound come to. */
const copyAt = ({options}: Pick<Got, 'options'>, size: OfflineQuality, audio: number) => {
  const opt = pickOption(options, size) || options[0];
  return {quality: opt.quality, sizeBytes: opt.sizeBytes || 0, audio};
};
const entryOf = (item: SaveItem, profileId: string, more: Partial<Saved>): Saved => ({
  id: item.id,
  profileId,
  title: item.title,
  showId: item.showId ?? null,
  showTitle: item.showTitle ?? null,
  season: item.season ?? null,
  episode: item.episode ?? null,
  year: item.year ?? null,
  cover: item.cover ?? null,
  duration: item.duration || 0,
  quality: '720',
  sizeBytes: 0,
  file: null,
  subs: subsOf(item),
  state: 'preparing',
  pct: 0,
  at: Date.now(),
  ...more,
});
const subsOf = (i: SaveItem): SavedSub[] => (i.subtitles || []).filter(t => t.url).slice(0, 64).map(t => ({label: t.label, lang: t.lang, url: t.url}));
const add = (list: Saved[]) => {
  const keys = new Set(list.map(rk));
  items = [...items.filter(x => !keys.has(rk(x))), ...list];
  emit();
  askWithDownload();
};

/** One film or episode of the server's onto this phone. */
export async function saveOffline(item: SaveItem, choose: Chooser, o: SaveOpts = {}): Promise<SaveResult> {
  await offlineRead;
  const profileId = getActiveProfile();
  if (!N || !profileId) return 'failed';
  await letGo([item.id], profileId);
  const was = get(item.id);
  if (was?.state === 'paused') return void resumeOffline(item.id), 'started';
  if (was && was.state !== 'failed') return 'already';
  try {
    const got = await lookAt(item.id);
    const pick = await decide(got, item, choose, o);
    if (!pick) return 'stopped';
    const {quality, sizeBytes, audio} = pick;
    const entry = entryOf(item, profileId, {quality, sizeBytes, audio, age: got.age, kept: o.kept || null});
    add([entry]);
    return drive(entry);
  } catch (e) {
    tell({kind: 'failed', it: entryOf(item, profileId, {state: 'failed', error: (e as Error)?.message, kept: o.kept || null})});
    return 'failed';
  }
}

/** Several, one after another; what has to be asked is asked once, with the first. `onSize`: it is known.
 *  Which of them are coming; null when the question was closed. */
export async function saveSeveral(all: SaveItem[], choose: Chooser, onSize?: (size: OfflineQuality) => void): Promise<string[] | null> {
  await offlineRead;
  const profileId = getActiveProfile();
  if (!N || !profileId) return [];
  await letGo(
    all.map(i => i.id),
    profileId,
  );
  const list = all.filter(i => !get(i.id) || get(i.id)!.state === 'failed');
  if (!list.length) return [];
  const secs = list.map(i => i.duration || 0);
  const times = secs.every(x => x > 0) ? secs.reduce((a, b) => a + b, 0) / secs[0] : list.length;
  const pick = await decide(await lookAt(list[0].id), list[0], choose, {}, times);
  if (!pick) return null;
  onSize?.(pick.size);
  const now = Date.now();
  add(list.map((i, n) => entryOf(i, profileId, {state: 'queued', bare: true, quality: pick.size, speaks: pick.speaks, at: now + n})));
  for (const i of list) inTurn(i.id, profileId);
  return list.map(i => i.id);
}
let line: Promise<unknown> = Promise.resolve();
const inTurn = (id: string, profileId: string) => {
  line = line.then(() => {
    const it = getFor(id, profileId);
    return it?.state === 'queued' && it.bare ? drive(it) : undefined;
  });
};
/** Its turn has come: what the file is like. Null: it was taken off meanwhile. */
async function fill(it: Saved): Promise<Saved | null> {
  const [item, got] = await Promise.all([api.item(it.id, it.profileId), lookAt(it.id)]);
  const spoken = it.speaks ? got.sounds.findIndex(t => !t.commentary && sameLang(t.language, it.speaks)) : -1;
  const audio = spoken >= 0 ? spoken : defaultSound(got.sounds, languages().heard, item.originalLanguage);
  put(it, {...copyAt(got, it.quality as OfflineQuality, audio), subs: subsOf(item as SaveItem), duration: item.duration || it.duration, age: got.age, bare: false});
  return getFor(it.id, it.profileId);
}

/** What is here of it is no use for what comes now, and goes. True: it is whole already, and has landed. */
async function letHalfGo(it: Saved): Promise<boolean> {
  if (!it.file) return false;
  const [at] = await N!.saves([it.key || ''], [it.file]).catch((): SaverStatus[] => []);
  if (at && (at.state === 'done' || (at.state === 'gone' && at.whole))) {
    await finish(it);
    return true;
  }
  await N!.remove(it.file).catch(() => false);
  put(it, {file: null, from: null, pct: 0});
  return false;
}

/** As far as it goes: the server makes the copy, then the saver brings it down. With no server it rests, and
 *  carries on by itself. `quiet`: nobody has just asked for it. */
async function drive(first: Saved, quiet = false): Promise<SaveResult> {
  let it = first;
  const k = rk(it);
  if (driving.has(k)) return 'already';
  driving.add(k);
  const alive = () => {
    const now = getFor(it.id, it.profileId);
    return !!now && now.state !== 'paused' && !removing.has(k);
  };
  const halt = () => (driving.delete(k), 'stopped' as const);
  try {
    put(it, {state: 'preparing', error: null, why: null, made: 0});
    if (it.bare) {
      const known = await fill(it);
      if (!known) return halt();
      it = known;
    }
    const says = await phoneSays();
    let st = await api.offlinePrepare(it.id, it.quality, says, it.audio || 0);
    if (st.state === 'error' && it.quality === 'original' && !(await lookAt(it.id)).options.some(o => o.quality === 'original')) {
      // begun when this phone was still given it: now the best that it is given (any other trouble
      // leaves what is here where it is, for Try again)
      if (await letHalfGo(it)) return 'started';
      const {audio} = it;
      const next = await fill(it);
      if (!next) return halt();
      it = {...next, audio};
      put(it, {audio});
      st = await api.offlinePrepare(it.id, it.quality, says, audio || 0);
    }
    let misses = 0;
    while (st.state === 'queued' || st.state === 'working') {
      if (!alive()) return halt();
      await sleep(st.state === 'working' && (st.progress || 0) > 0.8 ? 800 : 2000);
      try {
        st = await api.offlineStatus(it.id, it.quality, says, it.audio || 0);
        misses = 0;
        put(it, {made: st.progress || 0});
      } catch (e) {
        // (503: the drive the film lies on does not answer just now; the copy goes on when it is back)
        const status = e instanceof ApiError ? e.status : 0;
        if (status !== 503 && (status > 0 || ++misses >= 6)) throw e;
      }
    }
    if (!alive()) return halt();
    if (st.state !== 'ready' || !st.url) throw new Error(st.error || 'the server could not make it');
    const size = st.sizeBytes || it.sizeBytes || 0;
    // The rest of another file does not fit onto what is here. (One begun before `from` was noted is
    // known by its size.)
    const from = `${st.url}|${size}`;
    if (it.file && (it.from ? it.from !== from : it.sizeBytes !== size) && (await letHalfGo(it))) return 'started';
    if (!roomFor(size * (1 - (getFor(it.id, it.profileId)?.pct || 0)), await freeSpace())) throw new Error('no room');
    if (!alive()) return halt();
    // (each profile its own file: a child's copy and a grown-up's are never one)
    const key = `${it.profileId}-${it.id}-${it.quality}${it.audio ? `-a${it.audio}` : ''}`;
    const r = await N!.save(key, getBaseUrl() + st.url, mediaHeaders(), `${fileName(it)}.${st.whole?.ext || 'mp4'}`, copyName(it), prefs.wifiOnly && !it.mobile);
    put(it, {state: 'saving', key: r.key, file: r.file, from, whole: st.whole || null, sizeBytes: size, waitingWifi: false});
    tick();
    return 'started';
  } catch (e) {
    if (!alive()) return halt();
    driving.delete(k);
    if (e instanceof ApiError && e.status === 0) {
      put(it, {state: 'paused', why: 'offline'});
      if (!quiet) tell({kind: 'rests', it});
      return 'stopped';
    }
    const error = (e as Error)?.message || String(e);
    put(it, {state: 'failed', error});
    tell({kind: 'failed', it: {...it, error}});
    return 'failed';
  }
}

/** What is here of it stays; it carries on when the person says so. */
export async function pauseOffline(id: string) {
  const it = get(id);
  if (!it || !MOVING_STATES.includes(it.state) || it.state === 'paused') return;
  put(it, {state: 'paused', why: 'user', speed: 0, eta: 0});
  if (it.key) await N?.pauseSave(it.key).catch(() => false);
  driving.delete(rk(it));
}
/** Carry on, or try again: from what is here of it. */
export async function resumeOffline(id: string) {
  const it = get(id);
  if (it && (it.state === 'paused' || it.state === 'failed')) drive(it);
}
/** Only on Wi-Fi, but this one now. */
export function letOnMobile(id: string) {
  const it = get(id);
  if (!it) return;
  driving.delete(rk(it));
  put(it, {mobile: true});
  drive({...it, mobile: true});
}

/** Those that stopped without the person asking carry on: the app was closed, the line was gone. */
let carrying = false;
export async function carryOn() {
  if (carrying || !N) return;
  carrying = true;
  try {
    await offlineRead;
    for (const it of listOffline()) {
      if (driving.has(rk(it)) || !(ACTIVE_STATES.includes(it.state) || (it.state === 'paused' && it.why === 'offline'))) continue;
      if (it.bare) {
        put(it, {state: 'queued', why: null});
        inTurn(it.id, it.profileId);
      } else drive(it, true);
    }
    tick();
    // (copies from before ages were kept: Children mode hides what nobody knows an age of)
    for (const it of listOffline())
      if (it.age === undefined && it.state === 'done') {
        const said = await api.item(it.id).catch(e => e as {status?: number});
        if ('status' in said && !said.status) break; // (no server: another time)
        if ('age' in said && said.age !== undefined) put(it, {age: said.age});
      }
    for (const it of listOffline()) if (isOpen() && it.state === 'done' && lacks(it)) put(it, await extras(it));
  } finally {
    carrying = false;
  }
}

/** It is not coming: what there was of it goes. */
export async function cancelOffline(id: string) {
  const it = get(id);
  if (!it) return;
  driving.delete(rk(it));
  items = items.filter(x => rk(x) !== rk(it));
  emit();
  tell({kind: 'stopped', it});
  // (paused while the server was still making it: that work is for nobody now either)
  if (it.state === 'preparing' || (it.state === 'paused' && !it.file)) phoneSays().then(d => api.offlineCancel(id, it.quality, d, it.audio || 0)).catch(() => {});
  if (it.key) await N?.stopSave(it.key).catch(() => false);
  if (it.file) await N?.remove(it.file).catch(() => false);
}

/** Off the page at once; the files go when the Undo is over. `words`: what the toast says. */
export function removeOffline(which: string | Saved[], words?: string): void {
  const list = typeof which === 'string' ? items.filter(x => x === get(which)) : which;
  if (!list.length) return;
  const timer = setTimeout(async () => {
    for (const it of list.filter(x => removing.get(rk(x)) === timer)) await removeCopy(it);
  }, UNDO_MS);
  for (const it of list) removing.set(rk(it), timer);
  show();
  const undo = () => {
    for (const it of list) removing.delete(rk(it));
    show();
  };
  showToast(words || `Removed ${copyName(list[0])}`, UNDO_MS, {label: 'Undo', onPress: undo});
}
/** Taken off, and not gone yet. */
const leaving = (it: Saved) => removing.has(rk(it));
/** Asked for again before the Undo was over: the old copy goes now, not with the new one. */
const letGo = async (ids: string[], profileId: string) => {
  for (const it of items.filter(x => x.profileId === profileId && ids.includes(x.id) && leaving(x))) await removeCopy(it);
};
async function removeCopy(it: Saved) {
  if (it.key && it.state !== 'done') await N?.stopSave(it.key).catch(() => false);
  for (const f of [it.file, it.coverFile, ...it.subs.map(t => t.file)]) if (f) await N?.remove(f).catch(() => false);
  items = items.filter(x => rk(x) !== rk(it));
  removing.delete(rk(it));
  emit();
}

/** Watched on the TV, the website, or straight from the server: to the end, or up to a place. The copy keeps
 *  it, so it goes on from there with no server to ask as well. */
export function noteFromServer(progress: Record<string, {position?: number; duration?: number; finished?: boolean; updatedAt?: number}>) {
  const mine = new Set(listOffline().filter(c => !c.finishedAt).map(c => c.id));
  const profileId = getActiveProfile();
  let changed = false;
  items = items.map(c => {
    const p = c.profileId === profileId && mine.has(c.id) ? progress[c.id] : null;
    if (!p) return c;
    if (p.finished === true || (!!p.duration && (p.position || 0) / p.duration > FINISHED_AT)) {
      if (c.state !== 'done') return c;
      changed = true;
      return {...c, finishedAt: Math.min(p.updatedAt || Date.now(), Date.now())};
    }
    const at = resumeFrom(c, p);
    if (at.position === (c.position || 0)) return c;
    changed = true;
    return {...c, position: at.position, positionAt: Math.min(at.updatedAt || Date.now(), Date.now())};
  });
  if (changed) emit();
}

// ---- watching a copy ----
type Pending = {profileId: string; itemId: string; position: number; duration: number; at: number};
const readList = async <T,>(key: string): Promise<T[]> => {
  const list = JSON.parse((await AsyncStorage.getItem(key)) || '[]');
  return Array.isArray(list) ? list : [];
};
/** `owner`: whose copy it is. With no server reached yet no profile is in, and where they stopped is still theirs. */
export async function noteOfflineProgress(id: string, position: number, duration: number, owner?: string | null) {
  const profileId = owner || getActiveProfile();
  if (!profileId) return;
  const it = getFor(id, profileId);
  if (it) put(it, {position, positionAt: Date.now(), ...(!it.finishedAt && duration > 0 && position / duration > FINISHED_AT ? {finishedAt: Date.now()} : {})});
  try {
    await api.saveProgress(profileId, id, position, duration);
  } catch {
    // kept, and sent when the server answers again
    try {
      const list = await readList<Pending>(PROGRESS_KEY);
      const next = [...list.filter(p => !(p.profileId === profileId && p.itemId === id)), {profileId, itemId: id, position, duration, at: Date.now()}];
      await AsyncStorage.setItem(PROGRESS_KEY, JSON.stringify(next.slice(-50)));
    } catch {}
  }
}

// How long a copy really played while the server could not hear it: one entry a sitting, sent when it can.
// The server counts a report once by its id, so what plays after a part was sent goes under a new one.
const PLAYED_KEY = 'aurora.offline.played';
type PlayedSitting = {sitting: string; reportId: string; profileId: string; label: string; played: number; position: number; duration: number; firstAt: number; lastAt: number};
const newReportId = () => `ph-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const tenths = (n: number) => Math.round(n * 10) / 10;
// (one write at a time: the reports, five seconds apart, must not write over each other)
let playedChain: Promise<unknown> = Promise.resolve();
export function noteOfflinePlayed(s: {sitting: string; profileId: string; label: string; position: number; duration: number}, played: number) {
  if (!(played > 0)) return playedChain;
  playedChain = playedChain.then(async () => {
    try {
      const list = await readList<PlayedSitting>(PLAYED_KEY);
      const at = list.findIndex(p => p.sitting === s.sitting);
      const now = Date.now();
      if (at >= 0) list[at] = {...list[at], ...s, played: tenths(list[at].played + played), lastAt: now};
      else list.push({...s, reportId: newReportId(), played: tenths(played), firstAt: now - played * 1000, lastAt: now});
      await AsyncStorage.setItem(PLAYED_KEY, JSON.stringify(list.slice(-50)));
    } catch {}
  });
  return playedChain;
}
let flushingPlayed = false;
export async function flushOfflinePlayed(device?: {build?: string; model?: string}) {
  if (flushingPlayed) return;
  flushingPlayed = true;
  try {
    await playedChain;
    const list = await readList<PlayedSitting>(PLAYED_KEY);
    const sent = new Map<string, PlayedSitting>();
    for (const profileId of [...new Set(list.map(p => p.profileId))]) {
      const mine = list.filter(p => p.profileId === profileId);
      try {
        await api.reportWatched(profileId, mine, device);
        for (const p of mine) sent.set(p.reportId, p);
      } catch {}
    }
    if (!sent.size) return;
    // what was sent leaves; what played while it was on its way stays, as a new part
    await (playedChain = playedChain.then(async () => {
      const left: PlayedSitting[] = [];
      for (const p of await readList<PlayedSitting>(PLAYED_KEY)) {
        const was = sent.get(p.reportId);
        if (!was) left.push(p);
        else if (p.played > was.played + 0.05) left.push({...p, reportId: newReportId(), played: tenths(p.played - was.played), firstAt: was.lastAt});
      }
      await AsyncStorage.setItem(PLAYED_KEY, JSON.stringify(left));
    }));
  } catch {
  } finally {
    flushingPlayed = false;
  }
}

export async function flushOfflineProgress() {
  const c = (Platform.constants || {}) as {Brand?: string; Manufacturer?: string; Model?: string};
  flushOfflinePlayed({build: `Aurora phone ${PHONE_APP_VERSION}`, model: [c.Brand || c.Manufacturer || '', c.Model].filter(Boolean).join(' ') || undefined});
  try {
    const list = await readList<Pending>(PROGRESS_KEY);
    if (!list.length) return;
    const left: Pending[] = [];
    for (const p of list) {
      try {
        // (when it was watched: what the server heard since is newer, and stands)
        await api.saveProgress(p.profileId, p.itemId, p.position, p.duration, undefined, {at: p.at, sentAt: Date.now()});
      } catch {
        left.push(p);
      }
    }
    await AsyncStorage.setItem(PROGRESS_KEY, JSON.stringify(left));
    if (left.length < list.length) tell({kind: 'delivered'});
  } catch {}
}
