// Playing a file straight from the people who share it, keeping nothing. Not
// how Aurora is meant to be watched any more; it stays for who asks for it,
// under More and in "All files".
import { api } from "../api.js";
import { state } from "../state.js";
import { navigate } from "../router.js";
import { fallbackSources } from "../playstart.js";
import { ls } from "../store.js";

// What browsers often cannot decode; asked of this one, by the name it knows it by.
const VIDEO = { "H.265": 'video/x-matroska; codecs="hvc1.2.4.L123.B0"', AV1: 'video/x-matroska; codecs="av01.0.08M.08"' };
const SOUND = ["DTS", "DTS-HD", "TrueHD", "Atmos", "DD+"];
const probe = document.createElement("video");
const decodes = (tag) => !!probe.canPlayType(VIDEO[tag]);
// (an iPhone decodes H.265 but not in this wrapping: the server copies it into another)
const copies = (tag) => tag === "H.265" && ((/iPhone|iPod/.test(navigator.userAgent) && !!probe.canPlayType("application/vnd.apple.mpegurl")) || !!probe.canPlayType('video/mp4; codecs="hvc1.2.4.L123.B0"'));

const itemOf = (t, ep, s) => {
  const tags = s.tags || [];
  const hard = tags.filter((x) => VIDEO[x] && !decodes(x));
  const copy = hard.some(copies);
  const path = `${s.infoHash}/${s.fileIdx}`;
  return {
    id: `torrent|${s.infoHash}|${s.fileIdx}`, type: "movie",
    title: ep ? `${t.title} \u00b7 S${ep.season} E${ep.episode}` : t.title,
    year: t.year, cover: t.poster || null, backdrop: t.backdrop || null,
    videoUrl: `/stream/torrent/${path}`, downloadUrl: `/stream/torrent/${path}`, transcodeBase: `/stream/torrent/hls/${path}`,
    transcodeV: hard.length ? (copy ? "copy" : "h264") : tags.some((x) => SOUND.includes(x)) ? "copy" : "h264",
    videoCodecHint: copy ? "hevc" : null,
    needsTranscode: hard.length > 0 || tags.some((x) => SOUND.includes(x)),
    duration: t.length || t.runtime, subtitles: [], infoHash: s.infoHash, imdbId: t.imdbId,
    season: ep ? ep.season : undefined, episode: ep ? ep.episode : undefined,
    quality: s.quality, release: s.filename || null, _isTorrent: true,
    _chosen: true, // picked by hand: played even when a copy is here
    returnHash: location.hash,
  };
};

export const playFile = (t, ep, s, all = []) => {
  ls.set(`aurora-laststream-${t.imdbId}${ep ? `:${ep.season}:${ep.episode}` : ""}`, s.infoHash);
  const item = itemOf(t, ep, s);
  // the next ones, if nobody shares this one any more
  item._alts = fallbackSources(all, s).map((a) => itemOf(t, ep, a));
  item._probePromise = fetch(`/api/torrents/probe/${s.infoHash}/${s.fileIdx}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  state.pendingItems[item.id] = item;
  navigate(`#/play/${item.id}`);
  api.torrentSubtitles(t.isShow ? "series" : "movie", t.imdbId, item.season, item.episode, s.filename || s.title || null).then(({ subtitles }) => {
    if (!subtitles || !subtitles.length) return;
    item.subtitles = subtitles;
    document.dispatchEvent(new CustomEvent("torrent-subs", { detail: { id: item.id, subtitles } }));
  }).catch(() => {});
};
