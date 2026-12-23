// Saving a film or an episode onto this phone: the rules and the words, the website's (js/offline.js,
// offlineUi.js). Pure.
import {lengthWords} from '../../when';

export type OfflineQuality = 'ask' | 'original' | '1080' | '720' | '480';
/** How big a download is, in words: the website's (offlinePicker.js). */
export const SIZES: {id: OfflineQuality; label: string; sub: string}[] = [
  {id: 'original', label: 'Best', sub: 'As good as the movie itself. Takes the most room.'},
  {id: '720', label: 'Good', sub: 'About 1.7 GB for a movie'},
  {id: '480', label: 'Smaller', sub: 'About 800 MB for a movie'},
];
/** The one that was chosen; none while every download asks. (1080 was a choice of its own once.) */
export const sizeChosen = (q: OfflineQuality) => SIZES.find(s => s.id === (q === '1080' ? 'original' : q));

/** What the server can make of a file. `whole`: that one is the file itself. */
export type Option = {quality: string; sizeBytes: number; whole?: boolean};
export type Sound = {index: number; language?: string | null; title?: string | null; codec?: string | null; channels?: number; commentary?: boolean};

/** What a chosen size comes to for this file: that one, else the nearest smaller, else the smallest there is;
 *  and never a copy that takes more room than the file itself. Null for 'ask', or when nothing can be made. */
export function pickOption(options: Option[], pref: OfflineQuality): Option | null {
  if (!options.length || pref === 'ask') return null;
  const rank = (o: Option) => (o.quality === 'original' ? 9999 : Number(o.quality) || 0);
  const down = [...options].sort((a, b) => rank(b) - rank(a));
  const want = pref === 'original' ? 9999 : Number(pref);
  const pick = down.find(o => rank(o) <= want) || down[down.length - 1];
  return rank(down[0]) === 9999 && down[0].sizeBytes > 0 && down[0].sizeBytes <= pick.sizeBytes ? down[0] : pick;
}

/** The sizes, each with the room it takes here. All of them, as the answer is for every download; none when
 *  this file can only be had in one. */
export function sizeRows(options: Option[], times = 1) {
  const rows = SIZES.map(s => ({...s, copy: pickOption(options, s.id)}));
  if (new Set(rows.map(r => r.copy?.quality)).size < 2) return [];
  return rows.map(({id, label, sub, copy}) => ({id, label, sub: id === 'original' ? sub : null, size: copy!.sizeBytes ? fmtSize(copy!.sizeBytes * times) : ''}));
}

export const fmtSize = (b: number): string => {
  const gb = b / 1024 ** 3;
  return gb >= 10 ? `${Math.round(gb)} GB` : gb >= 0.95 ? `${gb.toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1024 ** 2))} MB`;
};
/** Is there room, with a little to spare? */
export const roomFor = (sizeBytes: number, freeBytes: number): boolean => !(sizeBytes > 0 && freeBytes > 0 && sizeBytes * 1.05 > freeBytes);
/** Would this file fit at that size? (`times`: that many of them) */
export const fits = (options: Option[], size: OfflineQuality, times: number, freeBytes: number) => roomFor((pickOption(options, size)?.sizeBytes || 0) * times, freeBytes);

// ---- the sound (one copy, one sound) ----
const LANG2: Record<string, string> = {eng: 'en', heb: 'he', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', spa: 'es', ita: 'it', rus: 'ru', jpn: 'ja', kor: 'ko', chi: 'zh', zho: 'zh', por: 'pt', ara: 'ar', dut: 'nl', nld: 'nl', swe: 'sv', nor: 'no', dan: 'da', fin: 'fi', pol: 'pl', tur: 'tr', hin: 'hi', tha: 'th', ukr: 'uk', gre: 'el', ell: 'el', cze: 'cs', ces: 'cs', hun: 'hu', rum: 'ro', ron: 'ro'};
const NAMES: Record<string, string> = {en: 'English', he: 'Hebrew', fr: 'French', de: 'German', es: 'Spanish', it: 'Italian', ru: 'Russian', ja: 'Japanese', ko: 'Korean', zh: 'Chinese', pt: 'Portuguese', ar: 'Arabic', nl: 'Dutch', sv: 'Swedish', no: 'Norwegian', da: 'Danish', fi: 'Finnish', pl: 'Polish', tr: 'Turkish', hi: 'Hindi', th: 'Thai', uk: 'Ukrainian', el: 'Greek', cs: 'Czech', hu: 'Hungarian', ro: 'Romanian'};
/** "eng", "en", "en-US", "iw" → "en" / "he" (the site's sameAudio, by the base language). */
const langBase = (l?: string | null) => {
  const x = String(l || '').toLowerCase().split(/[-_]/)[0];
  if (x === 'iw') return 'he';
  return LANG2[x] || x;
};
export const sameLang = (a?: string | null, b?: string | null) => !!a && !!b && a !== 'und' && b !== 'und' && langBase(a) === langBase(b);
/** "English", "Hebrew · 5.1", "English · commentary" — a sound, in words (the site's soundLabel). */
export function soundLabel(t: Sound | null | undefined): string {
  if (!t) return '';
  const base = langBase(t.language);
  let name = t.language && t.language !== 'und' ? NAMES[base] || '' : '';
  if (!name) name = t.title || (t.language && t.language !== 'und' ? String(t.language).toUpperCase() : `Sound ${Number(t.index || 0) + 1}`);
  const ch = t.channels || 0;
  const extra = [t.commentary ? 'commentary' : null, ch > 2 ? (ch === 6 ? '5.1' : ch === 8 ? '7.1' : `${ch} ch`) : null].filter(Boolean);
  return [name, ...extra].join(' · ');
}
/** The sound a copy is made with when the person does not choose: their own language (the
 *  dub the player remembers), else the film's original language, else the first. */
export function defaultSound(sounds: Sound[], liked?: string | null, original?: string | null): number {
  const fit = (t: Sound) => t && !t.commentary;
  if (liked) {
    const i = sounds.findIndex(t => fit(t) && sameLang(t.language, liked));
    if (i >= 0) return i;
  }
  if (original) {
    const i = sounds.findIndex(t => fit(t) && sameLang(t.language, original));
    if (i >= 0) return i;
  }
  return 0;
}

// ---- where a save stands ----
//   queued      waiting for its turn (one lands at a time)
//   preparing   the server is making the copy (or waits to)
//   saving      the bytes are coming onto the phone (waitingWifi: Wi-Fi only, on mobile data)
//   retrying    the line dropped — it carries on by itself
//   paused      what is saved stays; `why` 'user' waits for Resume, 'offline' carries on by itself
//   done        on this device
//   failed      didn't save — Retry, or Dismiss
export type JobState = 'queued' | 'preparing' | 'saving' | 'retrying' | 'paused' | 'done' | 'failed';
export const ACTIVE_STATES: JobState[] = ['queued', 'preparing', 'saving', 'retrying'];
/** On its way or resting part-way (a paused save keeps its place in "Saving now"). */
export const MOVING_STATES: JobState[] = ['queued', 'preparing', 'saving', 'retrying', 'paused'];

export const pctOf = (p?: number) => Math.max(0, Math.min(100, Math.round((Number(p) || 0) * 100)));

/** Where a copy stands, for whoever draws it. */
export type MarkState = 'none' | 'queued' | 'preparing' | 'saving' | 'retrying' | 'paused' | 'waiting' | 'failed' | 'saved';
export const markOf = (j: {state: JobState; waitingWifi?: boolean} | null | undefined): MarkState => {
  if (!j) return 'none';
  if (j.state === 'done') return 'saved';
  if (j.state === 'saving' && j.waitingWifi) return 'retrying';
  return j.state;
};
/** That, in a word. */
export function markWords(st: MarkState, pct = 0): string {
  switch (st) {
    case 'saved':
      return 'On this device';
    case 'saving':
      return `${pctOf(pct)}%`;
    case 'preparing':
      return 'Getting ready';
    case 'queued':
      return 'Waiting';
    case 'retrying':
      return 'Waiting for the connection';
    case 'paused':
      return 'Paused';
    case 'failed':
      return 'Try again';
    case 'waiting':
      return "When it's ready";
    default:
      return 'Download';
  }
}
/** Why one did not come. */
export const failWords = (error?: string | null) => (/room/i.test(error || '') ? 'Not enough room on this device' : "It didn't download");
type JobLike = {state: JobState; pct?: number; made?: number; error?: string | null; waitingWifi?: boolean; eta?: number};
/** What is said under one on its way. */
export function noteOf(j: JobLike): string {
  if (j.state === 'failed') return failWords(j.error);
  if (j.state === 'preparing' && pctOf(j.made)) return `${markWords('preparing')}, ${pctOf(j.made)}%`;
  if (j.state !== 'saving') return markWords(markOf(j), j.pct);
  if (j.waitingWifi) return 'Waiting for Wi-Fi';
  if (!j.eta || j.eta < 0) return 'Coming onto this device';
  return j.eta < 60 ? 'Less than a minute left' : `${lengthWords(j.eta)} left`;
}

// ---- the native saver's word → this app's ----
/** OfflineSaver.kt's state for one save. */
export type SaverStatus = {key: string; state: string; bytes?: number; total?: number; speed?: number; pausedBy?: string | null; error?: string | null; part?: number; whole?: boolean};
export function fromSaver(s: SaverStatus): {state: JobState | 'gone'; pct: number; waitingWifi: boolean; why?: 'user' | 'offline'; error?: string; speed: number; eta: number} {
  const total = s.total || 0;
  const pct = total > 0 ? Math.min(1, (s.bytes || 0) / total) : 0;
  const speed = s.speed || 0;
  const eta = speed > 0 && total > 0 ? Math.max(0, (total - (s.bytes || 0)) / speed) : 0;
  switch (s.state) {
    case 'done':
      return {state: 'done', pct: 1, waitingWifi: false, speed: 0, eta: 0};
    case 'failed':
      return {state: 'failed', pct, waitingWifi: false, error: s.error || 'the save stopped', speed: 0, eta: 0};
    case 'paused':
      return {state: 'paused', pct, waitingWifi: false, why: s.pausedBy === 'you' ? 'user' : 'offline', speed: 0, eta: 0};
    case 'retrying':
      return {state: 'retrying', pct, waitingWifi: false, speed: 0, eta: 0};
    case 'wifi':
      return {state: 'saving', pct, waitingWifi: true, speed: 0, eta: 0};
    case 'gone':
      return {state: 'gone', pct, waitingWifi: false, speed: 0, eta: 0};
    case 'queued':
      return {state: pct > 0 ? 'saving' : 'queued', pct, waitingWifi: false, speed: 0, eta: 0};
    default:
      return {state: 'saving', pct, waitingWifi: false, speed, eta};
  }
}

/** The saved episode after this one, among this phone's copies (Up next with no server). */
export function nextSaved<T extends {showId?: string | null; season?: number | null; episode?: number | null; state: JobState}>(all: T[], cur: T): T | null {
  if (!cur.showId || cur.season == null || cur.episode == null) return null;
  const later = all
    .filter(x => x.state === 'done' && x.showId === cur.showId && x.season != null && x.episode != null)
    .filter(x => x.season! > cur.season! || (x.season === cur.season && x.episode! > cur.episode!))
    .sort((a, b) => a.season! - b.season! || a.episode! - b.episode!);
  return later[0] || null;
}

/** "Silo S1 E2", or the film. */
export const copyName = (it: {title: string; showTitle?: string | null; season?: number | null; episode?: number | null}) =>
  it.showTitle && it.season != null && it.episode != null ? `${it.showTitle} S${it.season} E${it.episode}` : it.title;

// ---- where a saved copy begins ----
export type ServerRow = {position?: number; finished?: boolean; updatedAt?: number};
/** How far apart the phone's clock and the server's may be before one spot is
 *  called newer than the other. */
export const CLOCKS_APART_MS = 2 * 60 * 1000;
/** The copy's own spot, or the server's: when that is clearly newer (watched further on the TV since), or
 *  when the copy has none (it was never played here). A spot saved by an older build kept no time, and is
 *  never assumed older. The two times are two clocks, so a couple of minutes either way decides nothing. */
export function resumeFrom(copy: {position?: number; positionAt?: number}, srv: ServerRow | null | undefined): {position: number; updatedAt?: number} {
  const newer = !!copy.positionAt && ((srv && srv.updatedAt) || 0) > copy.positionAt + CLOCKS_APART_MS;
  if (srv && !srv.finished && (srv.position || 0) > 10 && (newer || !copy.position)) {
    return {position: srv.position || 0, updatedAt: srv.updatedAt};
  }
  return {position: copy.position || 0, updatedAt: copy.positionAt};
}
