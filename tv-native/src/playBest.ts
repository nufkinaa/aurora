// What a chosen source hands the player, and which ones stand behind it. Pure: no React, no network.
import type {Stream, TorrentPlayItem} from './api';
import {readPlay, streamPlan} from './avCaps';
import {pickable} from './releaseWords';

// The tags that mean "this device will not play it as-is" (the browser
// client's, screens/discover-detail.js): the remux is chosen up front instead
// of after ExoPlayer walks into a passthrough AudioTrack failure.
const VIDEO_TRANSCODE_TAGS = ['H.265', 'AV1'];
const AUDIO_TRANSCODE_TAGS = ['DTS', 'DTS-HD', 'TrueHD', 'Atmos', 'DD+'];

/** Cinemeta runtime ("152 min", "1h 52min", 152) -> seconds; 0 unknown. */
export const runtimeToSeconds = (runtime?: string | number | null): number => {
  if (!runtime) return 0;
  const str = String(runtime);
  const h = str.match(/(\d+)\s*h/i);
  const m = str.match(/(\d+)\s*m/i);
  if (h || m) return ((h ? +h[1] : 0) * 60 + (m ? +m[1] : 0)) * 60;
  const n = parseInt(str, 10);
  return isNaN(n) ? 0 : n * 60; // a bare number is minutes
};

/** The sources to fall back to, best first — the site's playstart.js
 *  fallbackSources: live, pickable, not reported bad here, most seeders first,
 *  the chosen one left out. */
export const fallbackSources = (streams: Stream[] | null | undefined, chosen: Pick<Stream, 'infoHash' | 'fileIdx'> | null, n = 3): Stream[] =>
  (streams || [])
    .filter(x => !!x && !(chosen && x.infoHash === chosen.infoHash && x.fileIdx === chosen.fileIdx))
    .filter(x => pickable(x) && !x.badHere && x.seeders > 0)
    .sort((a, b) => (b.seeders || 0) - (a.seeders || 0))
    .slice(0, n);

/** What the title is, for the play item. */
type PlayCtx = {
  type: 'movie' | 'series';
  imdbId: string;
  title: string;
  year?: number | null;
  season?: number | null;
  episode?: number | null;
  runtime?: string | number | null;
  poster?: string | null;
};

/** A source as the player takes it (the Sources screen's Stream button builds
 *  the same thing). */
export const streamPlayItem = (
  s: Pick<Stream, 'infoHash' | 'fileIdx' | 'quality'> & {tags?: string[] | null; filename?: string | null; release?: string | null; play?: unknown},
  c: PlayCtx,
): TorrentPlayItem => {
  const tags = s.tags || [];
  const needsVideo = tags.some(t => VIDEO_TRANSCODE_TAGS.includes(t));
  const needsAudio = tags.some(t => AUDIO_TRANSCODE_TAGS.includes(t));
  // The server's decision for THIS box, when the source list carried one
  // (TV round 2026-10-19: the box said what it decodes and passes through —
  // an HEVC source plays as it is on a TV that decodes HEVC, a DD+ one goes to
  // the soundbar untouched). The tag rule above is what stands without one.
  const plan = streamPlan(readPlay(s.play));
  return {
    id: `torrent|${s.infoHash}|${s.fileIdx}`,
    title: c.title,
    videoUrl: `/stream/torrent/${s.infoHash}/${s.fileIdx}`,
    transcodeBase: `/stream/torrent/hls/${s.infoHash}/${s.fileIdx}`,
    infoHash: s.infoHash,
    fileIdx: s.fileIdx,
    isTorrent: true,
    type: c.type === 'series' ? 'show' : 'movie',
    imdbId: c.imdbId,
    season: c.season || undefined,
    episode: c.episode || undefined,
    // the release's own name: the server ranks subtitle files against it
    // (websubs.rank, api.torrentSubtitles `release`)
    release: s.filename || s.release || undefined,
    needsTranscode: plan ? plan.needsTranscode : needsVideo || needsAudio,
    transcodeV: plan ? plan.transcodeV : needsVideo ? 'h264' : 'copy',
    duration: runtimeToSeconds(c.runtime),
    year: c.year ?? null,
    cover: c.poster ?? null,
    quality: s.quality,
  };
};
