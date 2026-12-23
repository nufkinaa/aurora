// Which trailer plays, and from where (elia, 2026-10-09: no WebView any more).
//
//   1. Apple's trailer, when the server finds one (src/media/trailers.js —
//      Apple's own HLS playlist, H.264 up to 1080p, no DRM).
//   2. A YouTube trailer, resolved HERE on the TV by the native AuroraTrailers
//      module (NewPipeExtractor, android/.../TrailersModule.kt) into a stream
//      ExoPlayer plays — YouTube binds those URLs to the address that asked, so
//      the server cannot do it for us.
//   3. Nothing. There is no embedded-player fallback.
//
// Every failure goes to the server (POST /api/trailer/report → a [trailer] log
// line and the healer's "TV trailers" check) and to the usage stats.
import {NativeModules} from 'react-native';
import {api} from './api';
import {isPhone} from './formFactor';
import {registerProfileCache} from './profileScope';
import {track} from './usage';

type TrailerSource = 'apple' | 'youtube';
export type ResolvedTrailer = {
  uri: string;
  // react-native-video's source.type: tells ExoPlayer the format outright
  type: 'm3u8' | 'mpd' | 'mp4';
  headers?: Record<string, string>;
  source: TrailerSource;
  kind: 'hls' | 'dash' | 'progressive';
  quality: number;
  imdbId: string | null;
  // the YouTube key this came from (for a fresh resolve and for reports)
  ytId?: string;
};

type NativeResolved = {url: string; mime: string; kind: 'hls' | 'dash' | 'progressive'; quality: number};
const native = NativeModules.AuroraTrailers as {resolve(id: string): Promise<NativeResolved>} | undefined;

// What would not play is left alone for a while: a video YouTube does not give
// out, or one the player refused, by everybody. A failure of the moment (no
// connection, too slow, the address turned away) says nothing about the video:
// what nobody asked for leaves it alone, a press on Trailer asks again.
// One that did resolve is kept for a few minutes, so the billboard coming back
// round does not ask YouTube twice.
const FAIL_MS = 30 * 60000;
const LINE_MS = 60000; // the connection went while the player had it: another one for now, and soon this one again
const LINE = /NETWORK_CONNECTION_(FAILED|TIMEOUT)/; // (ExoPlayer's names)
const KEEP_MS = 15 * 60000;
const failed = new Map<string, {until: number; quiet: boolean}>(); // YouTube keys, and Apple's playlists
const resolved = new Map<string, {at: number; r: ResolvedTrailer}>();
const fail = (key: string, quiet: boolean, ms = FAIL_MS) => failed.set(key, {until: Date.now() + ms, quiet});
const isOut = (key: string, quiet = false) => {
  const f = failed.get(key);
  return !!f && Date.now() < f.until && (quiet || !f.quiet);
};
// YouTube turns a whole address away at times ("confirm you're not a bot"). What nobody asked for
// (Home's quiet trailer) then leaves it alone for the evening; a press on Trailer still asks.
const AWAY_MS = 6 * 3600_000;
let turnedAway = 0;
const isAway = () => Date.now() - turnedAway < AWAY_MS;

const typeOf = (kind: NativeResolved['kind']): ResolvedTrailer['type'] =>
  kind === 'hls' ? 'm3u8' : kind === 'dash' ? 'mpd' : 'mp4';

const reportTrailerFailure = (o: {
  imdbId?: string | null;
  source: TrailerSource;
  stage: 'resolve' | 'play';
  why: string;
  id?: string;
}) => {
  const why = String(o.why || 'unknown').slice(0, 120);
  console.log('[trailer] fail', o.source, o.stage, o.imdbId || '-', o.id || '', why);
  track('feat', {f: 'trailer_fail', s: o.source, st: o.stage, w: why.slice(0, 40)});
  api.trailerReport({imdbId: o.imdbId || null, source: o.source, stage: o.stage, why, id: o.id}).catch(() => {});
};

// One YouTube key → a playable stream, on this TV. Rejects with the native
// code (blocked / unavailable / parse / network / timeout).
const resolveYoutube = async (id: string, imdbId: string | null, fresh = false): Promise<ResolvedTrailer> => {
  const hit = resolved.get(id);
  if (!fresh && hit && Date.now() - hit.at < KEEP_MS) return hit.r;
  if (!native) throw Object.assign(new Error('the trailer module is missing from this build'), {code: 'unavailable'});
  const n = await native.resolve(id);
  turnedAway = 0;
  failed.delete(id);
  const r: ResolvedTrailer = {uri: n.url, type: typeOf(n.kind), source: 'youtube', kind: n.kind, quality: n.quality, imdbId, ytId: id};
  resolved.set(id, {at: Date.now(), r});
  return r;
};

const why = (e: unknown) => {
  const x = e as {code?: string; message?: string};
  return `${x?.code || 'error'}: ${String(x?.message || e).slice(0, 100)}`;
};

// The trailer to play for one title, or null for "none". `youtubeIds` are the
// keys this screen already holds (Detail's streamMeta, the hero's meta): used
// when the server has none of its own or cannot be asked. `maxYoutube` caps how
// many keys are tried (each can take up to 30 s); `quiet`: nobody asked for it.
// `title`/`year` are carried for the log only.
async function resolveTrailer(o: {
  imdbId?: string | null;
  type: 'movie' | 'show';
  title?: string;
  year?: number | null;
  youtubeIds?: string[];
  maxYoutube?: number;
  quiet?: boolean;
}): Promise<ResolvedTrailer | null> {
  const imdbId = o.imdbId && /^tt\d+$/.test(o.imdbId) ? o.imdbId : null;
  let answer: Awaited<ReturnType<typeof api.trailer>> | null = null;
  if (imdbId) {
    try {
      answer = await api.trailer(imdbId, o.type);
    } catch {
      answer = null; // the server could not be asked: the keys we hold still work
    }
  }
  if (answer?.source === 'apple' && answer.hls && !isOut(answer.hls, o.quiet)) {
    return {uri: answer.hls, type: 'm3u8', source: 'apple', kind: 'hls', quality: answer.quality || 1080, imdbId};
  }
  const ids = [...new Set([...(answer?.source === 'youtube' ? answer.ids : []), ...(o.youtubeIds || [])])].filter(
    id => /^[\w-]{6,20}$/.test(id) && !isOut(id, o.quiet),
  );
  for (const id of ids.slice(0, o.maxYoutube ?? 3)) {
    if (o.quiet && isAway()) return null;
    try {
      return await resolveYoutube(id, imdbId);
    } catch (e) {
      const code = (e as {code?: string} | null)?.code;
      fail(id, code !== 'unavailable');
      reportTrailerFailure({imdbId, source: 'youtube', stage: 'resolve', why: why(e), id});
      if (code !== 'blocked') continue;
      const again = isAway();
      turnedAway = Date.now();
      if (again) break; // (it is the address: another video is turned away too)
    }
  }
  if (answer?.source === 'none') console.log('[trailer] none for', imdbId, o.title || '', answer.why || '');
  return null;
}

// Resolved AHEAD of need (elia, 2026-10-09: resolving takes 1-2 s and the
// hero holds 4.5 s before a trailer plays — so resolve during the hold, and
// on a title page the moment it opens, and the trailer is ready when asked
// for). One promise per title for 45 min (YouTube's stream addresses last
// hours; Apple's playlist is stable); a miss or a play failure forgets it,
// so the next ask tries again.
const prepared = new Map<string, {at: number; quiet: boolean; p: Promise<ResolvedTrailer | null>}>();
const PREP_MS = 45 * 60 * 1000;
// A profile is left: the trailers got ready for the titles IT was looking at
// go with it (profileScope.ts). What was learnt about the network — which
// sources failed — stays; that is the box's, not a person's.
registerProfileCache('trailers', () => {
  prepared.clear();
  resolved.clear();
});
export function prepareTrailer(o: Parameters<typeof resolveTrailer>[0]): Promise<ResolvedTrailer | null> {
  if (isPhone()) return Promise.resolve(null); // (there YouTube's own app plays them: phone/Overlays.tsx)
  const key = (o.imdbId && /^tt\d+$/.test(o.imdbId) ? o.imdbId : null) || (o.youtubeIds || [])[0] || '';
  if (!key) return resolveTrailer(o);
  const hit = prepared.get(key);
  // (nothing was found while nobody asked: a press asks for itself)
  if (hit && Date.now() - hit.at < PREP_MS) return hit.quiet && !o.quiet ? hit.p.then(r => r || prepareTrailer(o)) : hit.p;
  const p = resolveTrailer(o)
    .catch(() => null)
    .then(r => {
      if (!r && prepared.get(key)?.p === p) prepared.delete(key);
      return r;
    });
  prepared.set(key, {at: Date.now(), quiet: !!o.quiet, p});
  return p;
}

// The player gave up on a trailer: report it, and keep it from being picked
// again for a while. `begun`: it had played, or its address was an old one: it plays from a new one.
export const trailerPlayFailed = (t: ResolvedTrailer, reason: string, begun = false) => {
  if (t.imdbId) prepared.delete(t.imdbId);
  if (t.ytId) resolved.delete(t.ytId);
  if (!begun) fail(t.ytId || t.uri, false, LINE.test(reason) ? LINE_MS : FAIL_MS);
  reportTrailerFailure({imdbId: t.imdbId, source: t.source, stage: 'play', why: reason, id: t.ytId});
};

/** Its address was not given just now: it may no longer hold, or Android has cleared away what lay ready. */
export const isOldTrailer = (t: ResolvedTrailer) => Date.now() - (resolved.get(t.ytId || '')?.at || 0) > LINE_MS;

// A YouTube stream refused part-way (the extractor's current client has its
// stream URLs turned away after about a minute on some videos, HTTP 403 —
// NewPipe issue #13824): the same key resolved again, fresh. Null for Apple
// or when YouTube will not answer again.
export const refreshTrailer = async (t: ResolvedTrailer): Promise<ResolvedTrailer | null> => {
  if (t.source !== 'youtube' || !t.ytId) return null;
  try {
    const r = await resolveYoutube(t.ytId, t.imdbId, true);
    // (the next press starts from this address, not from the one that was refused)
    if (t.imdbId) prepared.set(t.imdbId, {at: Date.now(), quiet: false, p: Promise.resolve(r)});
    return r;
  } catch {
    return null;
  }
};
