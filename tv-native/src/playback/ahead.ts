// A HEAD START: the bytes a film starts with are asked for the moment the film is known, beside what a
// start waits for anyway (the screen's rate, the player being built), and wait in memory for the player
// (HeadStart.kt). Which bytes those are, the server says (its lib/tvkeys.js, api.start). Only for a file
// that plays as it is; without the answer the player asks for everything itself.
import {NativeModules} from 'react-native';
import {api, mediaHeaders} from '../api';
import {lastLineKbps} from '../av';
import {resumePoint} from '../episodeRules';
import {resumeOnKey} from './keyframes';
import {refreshTuning, tuning} from './tuning';
import {dubFor, isPacked, wayOf} from './way';

type Span = [number, number]; // [from, to)
type Saved = {position: number; duration?: number; finished?: boolean} | null | undefined;

export type Reads = {
  size: number;
  /** where the film begins; an index in front of it is part of the head */
  head: number;
  /** an index that is not in front */
  index: Span | null;
  /** bytes a second around the place that was asked about */
  rate: number;
  /** the whole pictures around it: [second, byte] */
  near: Span[];
};

const KB = 1024;
const MB = 1024 * KB;
/** This much film, when the memory allows it: 2.5 s start the player, the rest is what it reads while
 *  its own connection opens. */
const FILM_S = 10;
const LEAST_FILM = MB;
/** On the way to its place the player touches the first film there is. */
const TOUCH = 64 * KB;

/** The server's answer, or null. */
export const readReads = (answer: unknown): Reads | null => {
  const r = answer && typeof answer === 'object' ? (answer as {v?: unknown; reads?: unknown}) : null;
  const x = r && r.v === 1 && r.reads && typeof r.reads === 'object' ? (r.reads as Reads) : null;
  const n = (v: unknown) => typeof v === 'number' && isFinite(v) && v >= 0;
  const pair = (v: unknown) => Array.isArray(v) && v.length === 2 && n(v[0]) && n(v[1]);
  if (!x || !n(x.size) || !n(x.head) || !n(x.rate) || x.head >= x.size) return null;
  if (x.index != null && !(pair(x.index) && x.index[1] > x.index[0] && x.index[1] <= x.size)) return null;
  if (!Array.isArray(x.near) || !x.near.every(k => pair(k) && k[1] < x.size)) return null;
  return x;
};

/** The stretches a start at `at` seconds reads, `budget` bytes in all; `skipped`: the film before the
 *  place, which nobody will see (all of it when the place is not known). */
export const planAhead = (r: Reads, at: number, budget: number): {parts: Span[]; skipped: Span} => {
  const index = r.index && r.index[1] - r.index[0] <= budget / 4 ? r.index : null;
  const room = budget - (index ? index[1] - index[0] : 0);
  const film = Math.max(LEAST_FILM, FILM_S * r.rate);
  const parts: Span[] = [];
  let skipped: Span = [r.head, r.head];
  let from = 0;
  for (const [t, byte] of r.near) if (at > 0 && t <= at + 0.001) from = byte;
  if (from <= r.head + TOUCH) {
    const lost = at > 0 && !from; // (where it begins is not known: only the head)
    parts.push([0, Math.min(r.size, room, r.head + (lost ? TOUCH : film))]);
    if (lost) skipped = [r.size, r.size];
  } else {
    // a head too long for the memory is read from the network after all: it leaves room for some film
    const head = Math.min(r.head + TOUCH, Math.max(room / 2, room - film));
    parts.push([0, Math.floor(head)], [from, Math.min(r.size, from + Math.floor(Math.min(room - head, film)))]);
    skipped = [r.head, from];
  }
  if (index) parts.push(index);
  return {parts, skipped};
};

type Native = {
  begin: (film: Record<string, unknown>, quiet: boolean) => void;
  drop: (url: string) => void;
  start: () => Promise<{byte: number; tracks: number; sound: number; picture: number; servedKb: number; leadMs: number}>;
};
const native = (): Native | null => (NativeModules as {AuroraAhead?: Native}).AuroraAhead || null;

export const beginAhead = (url: string, r: Reads, at: number, budget: number, quiet = false) => {
  const {parts, skipped} = planAhead(r, at, budget);
  try {
    native()?.begin({url, headers: mediaHeaders(), size: r.size, rate: r.rate, full: tuning().startBufferMs, parts, skipped}, quiet);
  } catch {}
};
export const dropAhead = (url: string) => {
  try {
    native()?.drop(url);
  } catch {}
};

/** How the start that just ended went, as the player saw it; null without the native side. */
export const startSeen = async () => {
  try {
    return (await native()?.start()) || null;
  } catch {
    return null;
  }
};

export const askReads = (id: string, at: number): Promise<Reads | null> => api.start(id, at, isPacked(id)).then(readReads, () => null);

/** What a start of this file asks first, asked before the press. `bytes`: its Play is in focus, so its
 *  first bytes too, if the server's tuning says so; the answer is then the film to drop on leaving. */
export const warmStart = async (id: string, profileId: string, saved: Saved, bytes = false): Promise<string | null> => {
  refreshTuning();
  const at = resumePoint(saved, saved?.duration) || 0;
  const [it, reads] = await Promise.all([api.item(id, profileId).catch(() => null), askReads(id, at)]);
  const t = tuning();
  if (!bytes || !it || !reads || !t.headStart || !t.headStartPageKb || it.unavailable) return null;
  const way = wayOf(it, dubFor(profileId, it));
  const line = lastLineKbps();
  // (a line that is not twice as fast as the film: its room is for what is being done now)
  if (way.kind !== 'direct' || (line != null && line * 125 < 2 * reads.rate)) return null;
  beginAhead(way.url, reads, resumeOnKey(at, reads.near.map(k => k[0])), t.headStartPageKb * KB, true);
  return way.url;
};
