// Pictures, before the cards that draw them exist: while the remote is at rest, those of the cards
// just beyond what is mounted are fetched and decoded into the image pipeline's memory cache.
//
//  • Same address and same headers as the card (cardArt.ts prefetchable): the caches are keyed by
//    address, and a server that needs a sign-in answers 401 without the session. Image.prefetch
//    takes no headers and stops at the disk cache, hence ArtPrefetchModule.kt.
//  • At rest only (settle.ts): a held key never starts a fetch, and any move drops what had not
//    started. Fewer on a slow or low-memory box (limits()).
import {NativeModules} from 'react-native';
import type {ImgSource} from './api';
import {markDrawn, wasDrawn} from './blur';
import {isLite, isLowRam} from './perfTier';
import {registerProfileCache} from './profileScope';
import {onMove, whenSettled} from './settle';

type Fetch = (uri: string, headers: Record<string, string> | null) => Promise<'hit' | 'ok' | 'fail'>;
/** `prefetch`: fetched and decoded; `fetch`: only fetched. */
type Native = {prefetch: Fetch; fetch: Fetch};
let native: Native | undefined = (NativeModules as {AuroraArt?: Native}).AuroraArt;

/** No focus move for this long = the remote is at rest. */
export const IDLE_MS = 300;

type ArtLimits = {
  /** Cards beyond the mounted window, along the focused shelf. */
  row: number;
  /** Shelves below the mounted ones whose first cards are fetched. */
  shelves: number;
  /** Grid rows beyond the ones the list has rendered. */
  gridRows: number;
  /** Pictures per rest, all told. */
  total: number;
  /** Requests at once. */
  flying: number;
};
// Decoded, a poster is ~0.4 MB at 1080p: the full plan is at most ~8 MB of evictable cache.
export const LIMITS: ArtLimits = {row: 6, shelves: 2, gridRows: 2, total: 20, flying: 4};
// A slow box: the decodes share its cores with the UI.
export const LIMITS_LITE: ArtLimits = {row: 4, shelves: 1, gridRows: 1, total: 10, flying: 2};
// Short of memory.
export const LIMITS_LOW: ArtLimits = {row: 2, shelves: 0, gridRows: 0, total: 4, flying: 1};
export const limits = (): ArtLimits => (isLowRam() ? LIMITS_LOW : isLite() ? LIMITS_LITE : LIMITS);

/** What to fetch: in order, each address once, nothing this run already has,
 *  at most `max`. Pure. */
export function planPrefetch(
  sources: (ImgSource | null | undefined)[],
  known: (uri: string) => boolean,
  max: number,
): ImgSource[] {
  const out: ImgSource[] = [];
  const seen = new Set<string>();
  for (const s of sources) {
    if (out.length >= max) break;
    if (!s || !s.uri || seen.has(s.uri) || known(s.uri)) continue;
    seen.add(s.uri);
    out.push(s);
  }
  return out;
}

// One wish per place that has one (the focused shelf, Home's shelves below, a grid); each is a
// function, so nothing is computed until the rest comes.
const wants = new Map<string, () => (ImgSource | null | undefined)[]>();
// (the way to withdraw the pending rest, settle.ts)
let timer: (() => void) | null = null;
let queue: ImgSource[] = [];
let flying = 0;
// Waiting or in flight (so a rest does not ask twice for one).
const asked = new Set<string>();
// Only the bytes of these: what a press may open, on a box that is short of memory.
let bytes = new WeakSet<ImgSource>();
let batch = {n: 0, hit: 0, ok: 0, fail: 0, t0: 0};

const pump = () => {
  const max = limits().flying;
  while (native && flying < max && queue.length) {
    const s = queue.shift()!;
    flying++;
    const b = batch;
    const whole = !bytes.has(s);
    native[whole ? 'prefetch' : 'fetch'](s.uri, s.headers || null)
      .then(
        r => r,
        () => 'fail' as const,
      )
      .then(r => {
        flying--;
        b[r === 'hit' || r === 'ok' ? r : 'fail']++;
        asked.delete(s.uri);
        // in the cache: a card that mounts now skips the blur-up placeholder
        if (whole && r !== 'fail') markDrawn(s.uri);
        if (b.hit + b.ok + b.fail === b.n) {
          console.log(`[art] prefetch n=${b.n} hit=${b.hit} ok=${b.ok} fail=${b.fail} ms=${Date.now() - b.t0}`);
        }
        pump();
      });
  }
};

const wish = (all: (ImgSource | null | undefined)[]) => {
  const plan = planPrefetch(all, u => asked.has(u) || wasDrawn(u), limits().total);
  for (const s of plan) asked.add(s.uri);
  return plan;
};
/** These, now: a phone has no remote whose rest to wait for. */
export const artNow = (all: (ImgSource | null | undefined)[]) => {
  if (!native) return;
  dropQueued(); // (first: what still waits and is wanted now is in the new plan)
  add(all);
};
const add = (all: (ImgSource | null | undefined)[]) => {
  const plan = wish(all);
  if (!plan.length) return;
  if (!queue.length) batch = {n: 0, hit: 0, ok: 0, fail: 0, t0: Date.now()};
  batch.n += plan.length;
  queue.push(...plan);
  pump();
};
/** What the next press may open, before whatever else waits. (A box that is short of memory has the bytes
 *  here by then, and decodes the picture when it is shown: the way to the server is what takes long.) */
export const artFirst = (all: (ImgSource | null | undefined)[]) => {
  if (!native) return;
  const plan = wish(all);
  if (!plan.length) return;
  if (isLowRam()) for (const s of plan) bytes.add(s);
  if (!queue.length && !flying) batch = {n: 0, hit: 0, ok: 0, fail: 0, t0: Date.now()};
  batch.n += plan.length;
  queue.unshift(...plan);
  pump();
};

const fire = () => {
  timer = null;
  const all: (ImgSource | null | undefined)[] = [];
  for (const w of wants.values()) {
    try {
      all.push(...w());
    } catch {}
  }
  add(all); // (behind what the next press may open, which the same rest has just asked for)
};

// What a rest had queued and not started is dropped by the next move.
const dropQueued = () => {
  if (!queue.length) return;
  for (const s of queue) asked.delete(s.uri);
  batch.n -= queue.length;
  queue = [];
};
// Any focus move, also one that did not come through artIdle (a hero button, the rail). What the places wished
// for is over with it too: those on the page where focus lands say anew what they want, right behind this. (The
// shelves of a page that was only passed through went first, and the wall that was rested on got nothing.)
onMove(() => {
  dropQueued();
  wants.clear();
});

/** Focus moved. `slot` now wants these pictures when the remote next rests;
 *  whatever an earlier rest had queued and not started is dropped. */
export function artIdle(slot: string, sources: () => (ImgSource | null | undefined)[]) {
  if (!native) return;
  wants.set(slot, sources);
  dropQueued();
  // (two shelves' handlers call this for one press)
  const now = Date.now();
  if (timer && askedAt === now) return;
  timer?.();
  askedAt = now;
  timer = whenSettled(fire, IDLE_MS);
}
let askedAt = 0;

registerProfileCache('artPrefetch', () => {
  timer?.();
  timer = null;
  wants.clear();
  dropQueued();
});

/** A place stops wishing (its screen went away). */
export function artForget(slot: string) {
  wants.delete(slot);
}

export const _artInternals = {
  setNative: (n: Native | undefined) => {
    native = n;
  },
  reset: () => {
    timer?.();
    timer = null;
    askedAt = 0;
    wants.clear();
    queue = [];
    flying = 0;
    asked.clear();
    bytes = new WeakSet();
  },
  flying: () => flying,
  queued: () => queue.length,
};
