// The pages of the titles that are on this phone, or on their way to it, kept beside the copies: what the
// page says and its pictures. They are asked for as soon as a copy is being saved, and go with the last one.
// What is in them and when: pageRules.ts. (The website's js/offlinePage.js.)
//
//   aurora.offline.pages            which there are, and which of them are whole
//   aurora.offline.page.<whose|id>  what one says
//   aurora.offline.pics.<whose|id>  its pictures: what each is of, and its file beside the copies
import AsyncStorage from '@react-native-async-storage/async-storage';
import {useEffect, useState} from 'react';
import {NativeModules} from 'react-native';
import {api, ApiError, artSrc, getActiveProfile, ImgSource, imgSrc, Item} from '../../api';
import {noAnswer} from '../../authFlow';
import {logoArt, lyingPictures, sizedArt} from '../../cardArt';
import {isOpen} from '../../realtime';
import {peopleOf} from '../../title/around';
import {titleIdOf} from './hereRules';
import {againAfter, FACES, Kept, Mark, stillsOf, titlesOf, wantsPage, Words, wordsOf} from './pageRules';
import {everyCopy, listOffline, offlineRead, onCopies, Saved} from './store';

const N = (NativeModules as {AuroraOffline?: {fetchSmall(url: string, headers: Record<string, string>, name: string): Promise<string | null>; remove(path: string): Promise<boolean>}}).AuroraOffline;
const LIST = 'aurora.offline.pages';
const pageKey = (k: string) => `aurora.offline.page.${k}`;
const picsKey = (k: string) => `aurora.offline.pics.${k}`;
const FIRST_MS = 1000;
const SOON_MS = 300;
const PX = {large: 1280, still: 128, face: 110}; // (the last two as wide as they are drawn)

const read = async <T,>(key: string): Promise<T | null> => {
  try {
    return JSON.parse((await AsyncStorage.getItem(key)) || 'null');
  } catch {
    return null;
  }
};
/** (a phone with no room left says no: the copies come first, and this is asked for again) */
const write = (key: string, v: unknown) => AsyncStorage.setItem(key, JSON.stringify(v)).then(() => true, () => false);
const forget = (key: string) => AsyncStorage.removeItem(key).catch(() => {});

const keyOf = (who: string, id: string) => `${who}|${id}`;
let marks: Record<string, Mark> = {};
let marksRead: Promise<void> | null = null;
const known = () => (marksRead = marksRead || read<typeof marks>(LIST).then(m => void (marks = m || {})));

const subs = new Set<(k: string) => void>();
const say = (k: string) => {
  for (const fn of [...subs]) fn(k);
};
const readPage = async (k: string): Promise<Kept | null> => {
  const [words, pics] = await Promise.all([read<Words>(pageKey(k)), read<Kept['pics']>(picsKey(k))]);
  return words && {...words, pics: pics || {}};
};

// ---- one title's ----
const nameOf = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (h * 33) ^ s.charCodeAt(i);
  return (h >>> 0).toString(36);
};
const isWanted = (k: string) => everyCopy().some(c => keyOf(c.profileId, titleIdOf(c)) === k);
/** True: nothing is missing. */
async function keep(who: string, id: string, copies: Saved[]): Promise<boolean> {
  const k = keyOf(who, id);
  const had = await readPage(k);
  let lib: Item | null = null;
  try {
    lib = await api.item(id, who);
  } catch (e) {
    if ((e as ApiError).status !== 404) throw e; // (taken off the server since: what is known without it)
  }
  const [c] = copies;
  const show = titleIdOf(c) !== c.id;
  const type = show ? 'series' : 'movie';
  let unsaid = false; // the catalogue gave no answer: what was known stays, and it is asked again
  const quietly = (e: ApiError) => {
    if (e.status !== 404) unsaid = true;
    return null;
  };
  const imdbId = lib?.imdbId || had?.imdbId || (await api.imdbFor(show ? 'show' : 'movie', lib?.title || (show && c.showTitle) || c.title, lib?.year || c.year).catch(quietly))?.imdbId || null;
  const [meta, x] = imdbId ? await Promise.all([api.discoverMeta(type, imdbId).catch(quietly), api.xray({type, imdbId}).catch(() => null)]) : [];
  const words = wordsOf(lib, meta || null, imdbId, x ? peopleOf(x) : [], copies);
  words.lib = words.lib || had?.lib || null;
  words.meta = words.meta || had?.meta || null;
  if (!words.people.length) words.people = had?.people || [];
  if (!isWanted(k)) return true;
  marks = {...marks, [k]: {...(marks[k] || {has: []}), imdbId}};
  // (its words first: with those alone it is a page)
  if (!(await write(LIST, marks)) || !(await write(pageKey(k), words))) return false;
  say(k);

  const pics = had?.pics || {};
  const large = lyingPictures({imdbId, backdrop: meta?.backdrop || lib?.backdrop} as Parameters<typeof lyingPictures>[0]);
  const stills = stillsOf(words, copies);
  const still = (l: typeof stills) => l.map(({of, from}): [string, (ImgSource | null)[]] => [of, from.map(u => (u.startsWith('/img/frame/') ? imgSrc(u) : artSrc(u, PX.still).src))]);
  const wanted: [string, (ImgSource | null)[]][] = [
    ['large', large.map(u => sizedArt(u, PX.large))],
    ['name', [logoArt(imdbId)]],
    ...still(stills.slice(0, copies.length)),
    ...words.people.slice(0, FACES).map((p): [string, (ImgSource | null)[]] => [p.photo || '', [artSrc(p.photo, PX.face).src]]),
    ...still(stills.slice(copies.length)),
  ];
  for (const [of, from] of wanted) {
    if (!of || pics[of]) continue;
    for (const src of from) {
      if (!src || pics[of]) continue;
      if (!isWanted(k) || getActiveProfile() !== who) return true;
      const file = await N!.fetchSmall(src.uri, src.headers || {}, `page-${nameOf(k)}-${nameOf(of)}.jpg`).catch(() => null);
      if (!file && !isOpen()) return false; // (the line is gone: the others would only be waited for)
      if (!file) continue;
      pics[of] = file;
      await write(picsKey(k), pics);
    }
  }
  say(k);
  if (unsaid || (large.length && !pics.large)) return false;
  marks = {...marks, [k]: {whole: Date.now(), has: copies.map(x => x.id), imdbId}};
  return write(LIST, marks);
}

/** What was kept for a title goes with its last copy. (One that was taken off is there until its Undo is over.) */
async function tidy() {
  const here = new Set(everyCopy().map(c => keyOf(c.profileId, titleIdOf(c))));
  for (const k of Object.keys(marks).filter(x => !here.has(x))) {
    for (const f of Object.values((await read<Kept['pics']>(picsKey(k))) || {})) await N!.remove(f).catch(() => false);
    await Promise.all([forget(pageKey(k)), forget(picsKey(k))]);
    marks = Object.fromEntries(Object.entries(marks).filter(([x]) => x !== k));
    await write(LIST, marks);
  }
}

// ---- all of them, one after another ----
const tried = new Map<string, {about: string; n: number; next: number}>();
let timer: ReturnType<typeof setTimeout> | undefined;
async function follow() {
  await Promise.all([offlineRead, known()]);
  await tidy();
  const who = getActiveProfile();
  if (!who) return;
  let next = Infinity;
  for (const [id, copies] of titlesOf(listOffline())) {
    if (getActiveProfile() !== who) return;
    const k = keyOf(who, id);
    if (!wantsPage(marks[k], copies, Date.now())) continue;
    // (one more copy, or one that has landed: at once)
    const about = copies.map(c => `${c.id}${c.state === 'done'}`).sort().join();
    const was = tried.get(k)?.about === about ? tried.get(k)! : {about, n: 0, next: 0};
    if (Date.now() >= was.next) {
      let whole = false;
      try {
        whole = await keep(who, id, copies);
      } catch (e) {
        if (noAnswer(e)) return void later(againAfter(3)); // (nobody there: also when the socket is back)
      }
      if (whole) {
        tried.delete(k);
        continue;
      }
      tried.set(k, {about, n: was.n + 1, next: Date.now() + againAfter(was.n + 1)});
    }
    next = Math.min(next, tried.get(k)!.next);
  }
  if (next < Infinity) later(next - Date.now());
}
const later = (ms: number) => {
  clearTimeout(timer);
  timer = setTimeout(followPages, Math.max(FIRST_MS, ms));
};
let running: Promise<void> | null = null;
let more = false;
/** Keeps the page of every copy that has none, and lets go those of copies that went. */
export const followPages = (): Promise<void> => {
  more = true; // (one that starts or lands while the others are looked after has its turn)
  running =
    running ||
    (async () => {
      try {
        while (more && N) {
          more = false;
          await follow();
        }
      } catch {}
      running = null;
    })();
  return running;
};
/** From now on, whenever a copy comes or goes. */
export function startPages(): () => void {
  let soon: ReturnType<typeof setTimeout> | undefined;
  let was: string | null = null;
  const look = () => {
    const now = everyCopy()
      .map(c => `${c.profileId}|${c.id}|${c.state === 'done'}`)
      .join();
    if (now === was) return;
    was = now;
    clearTimeout(soon);
    soon = setTimeout(followPages, SOON_MS);
  };
  const off = onCopies(look);
  return () => {
    off();
    clearTimeout(soon);
    clearTimeout(timer);
  };
}

/** The page kept of a title; undefined while that is looked up. */
export function useKept(who: string | null, id: string | null): Kept | null | undefined {
  const k = who && id ? keyOf(who, id) : null;
  const [got, setGot] = useState<{k: string | null; page: Kept | null}>();
  useEffect(() => {
    let on = true;
    const look = () => void readPage(k!).then(page => on && setGot({k, page}));
    if (!k) return setGot({k, page: null});
    look();
    const fn = (which: string) => which === k && look();
    subs.add(fn);
    return () => {
      on = false;
      subs.delete(fn);
    };
  }, [k]);
  return got && got.k === k ? got.page : undefined;
}
/** The title on this phone that the catalogue knows by this number. */
export const idHere = (who: string | null, imdbId?: string | null): string | null => {
  known();
  const k = who && imdbId ? Object.keys(marks).find(x => x.startsWith(`${who}|`) && marks[x].imdbId === imdbId) : null;
  return k ? k.slice(who!.length + 1) : null;
};
