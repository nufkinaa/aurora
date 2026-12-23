// JIT full-timeline streaming. The player (and Apple's fullscreen) gets a COMPLETE
// VOD playlist up front, with exact segment boundaries from the video track's
// keyframe index, and segments are made on demand by rolling producers: a seek is
// only the player fetching segment #1042.
//
// THE CONTRACT: the playlist is a promise about every segment, and it has to hold no
// matter where a producer was started. So a producer never decides a boundary, and
// nothing about ffmpeg's splitting is predicted:
//  • ffmpeg writes ONE FILE PER GOP and reports each file's real start time;
//  • this module groups those files into segments by their measured timestamps
//    (segment k is the GOPs that start in [table[k].start, table[k+1].start)),
//    and only then gives the result its public name (segNNNNN), atomically;
//  • a segment is published only if a keyframe really sits on its declared
//    start and end (±2ms). If the file's index lied, the job fails fast, the
//    file is remembered as declined, and the client takes the non-jit path.
//
// Timestamps: -copyts plus one CONSTANT offset (TS_OFFSET_SEC), so media time ==
// movie time + 10s everywhere. Without it, the negative DTS at the top of a film
// (B-frame reordering) makes ffmpeg shift that one producer's whole run. fMP4 gets
// absolute tfdt and no edit list for the same reason.
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn } = require("child_process");
const config = require("../config");
const { parseMkvIndex } = require("./mkvindex");
const { parseMp4Index } = require("./mp4index");
const sound = require("./sound");
// a dir is never deleted on the event loop (renamed away, removed in the background)
const { removeDir, isLeftover } = require("../lib/rmqueue");
const joinfiles = require("../lib/joinfiles");
let startfirstMod = null;
const startfirst = () => startfirstMod || (startfirstMod = require("../lib/startfirst"));

const TARGET_SEG_SEC = 6;
// The copy's sound: the film's track made stereo AAC at 192 kbit/s, never less.
const COPY_AUDIO_KBPS = 192;
const IDLE_MS = 150000;
const WAIT_POLL_MS = 100;
const SLOW_PIECE_MS = 4000; // a player waited this long for a piece, or as long as the piece plays: slow (the healer counts them)
const SEGMENT_WAIT_MS = 90000; // torrents legitimately wait on the swarm
const TS_OFFSET_SEC = 10; // constant media-clock offset (Apple's own segmenter uses 10s too)
const BOUNDARY_TOL_SEC = 0.002; // cue times and packet times are both ms-exact
const COVER_AHEAD = 3; // a producer "covers" a segment this close to its write head
const SEEK_BACK_SEC = 1; // aim BEFORE the wanted keyframe (see producerArgs)
const MAX_SPAWNS_PER_WAIT = 3; // per waiting request: a producer that keeps dying
const ALGO = 2; // bump when the table rule changes: declined files are re-tried

// dir -> job (see jobFor)
const jobs = new Map();
const tables = new Map(); // indexKey -> { key, table, durationSec }

// ---------- files jit has to decline ----------
// A file whose index disagreed with its real keyframes once will disagree every
// time: remembered across restarts, so its playlist is refused up front and the
// client takes the non-jit path instead of a stream that fails where the damage is.
let declinedFile = path.join(config.CACHE_DIR, "jit-declined.json");
let declined = null; // key -> { why, at }
const loadDeclined = () => {
  if (declined) return declined;
  declined = new Map();
  try {
    const raw = JSON.parse(fs.readFileSync(declinedFile, "utf8"));
    if (raw && raw.algo === ALGO && raw.keys) {
      for (const [k, v] of Object.entries(raw.keys)) declined.set(k, v);
    }
  } catch {}
  return declined;
};
// (beside it, then renamed: on a full disk, or by a server killed as it writes, the list would
// be left empty, and every film on it would break once more for whoever plays it)
const saveDeclined = (map) => {
  try { require("../lib/jsonstore").atomicWriteSync(declinedFile, JSON.stringify({ algo: ALGO, keys: Object.fromEntries(map) }), { durable: false }); } catch {}
};
const decline = (key, why) => {
  if (!key) return;
  const map = loadDeclined();
  map.set(key, { why, at: Date.now() });
  while (map.size > 500) map.delete(map.keys().next().value);
  tables.delete(key);
  saveDeclined(map);
};
const declinedReason = (key) => loadDeclined().get(key)?.why || null;
// The whole list, for the healer and the admin's "retry" action:
// [{ key, why, at }]. A key is "<library id>-<file mtime>[|enc]".
const declinedList = () => [...loadDeclined()].map(([key, v]) => ({ key, why: (v && v.why) || "", at: (v && v.at) || 0 }));
// Forget ONE entry (the file was replaced): true when something was removed.
const forgetDeclined = (key) => {
  const map = loadDeclined();
  if (!map.delete(key)) return false;
  saveDeclined(map);
  return true;
};
// The key an ENCODED rendition of a source is declined under (see jobFor).
const encKey = (key) => `${key}|enc`;
// ...and one of the finer cuts (cutOf): the next playlist has the ordinary cut again, and who
// is in the film goes on with what they have. On cut k the encodes are held against by
// themselves: the copy beside them is as good as it was.
const cutKey = (key, cut) => `${key}|cut-${cut}`;
// …and one made on the graphics card (hwenc.js): a boundary the card's
// encoder misses is held against the card's encodes of that file only.
const hwKey = (key) => `${key}|hw`;
const blamed = (entry, enc, hw) => {
  if (!entry.key) return null;
  if (hw) return hwKey(entry.key);
  const key = entry.cut ? cutKey(entry.key, entry.cut) : entry.key;
  return enc && entry.cut !== "g" ? encKey(key) : key;
};

// ---------- the segment table ----------
// `index.cues` are the VIDEO track's cue points (mkvindex). A segment starts on a
// cue and runs to the first cue at least TARGET_SEG_SEC later. Any rule would do:
// only the cue times have to be real keyframes.
const buildTable = (index, least = TARGET_SEG_SEC) => {
  const cues = index.cues.filter((c) => c.t < index.durationSec);
  if (!cues.length || cues[0].t > 1) return null; // must start at the top
  const table = [];
  let i = 0;
  while (i < cues.length) {
    const start = cues[i].t;
    let j = i + 1;
    while (j < cues.length && cues[j].t < start + least) j++;
    const end = j < cues.length ? cues[j].t : index.durationSec;
    table.push({ start, dur: Math.max(0.04, end - start) });
    i = j;
  }
  // A cue within a sliver of the file's end would declare a near-empty final segment:
  // fold it into the previous one. Only the LAST segment can be a sliver (mid-table
  // gaps are real GOP lengths).
  if (table.length >= 2) {
    const last = table[table.length - 1];
    if (last.dur < 0.5) {
      table.pop();
      const prev = table[table.length - 1];
      prev.dur = index.durationSec - prev.start;
    }
  }
  return table;
};

// ---------- a finer cut ----------
// A player begins at the start of the segment that holds the spot, and with six seconds and
// more to one that is often two or three keyframes too early: film nobody asked for is made,
// sent and decoded first. Apple's player takes only whole segments, so there the whole of it,
// up to ten seconds and megabytes, is the wait; and a piece that has to be ENCODED goes out to
// nobody before it is whole. So the playlists have a finer cut, and every address in them says
// which (?cut=); an address without it is the ordinary cut, as in a playlist handed out before
// (and as the torrent side has it).
//   k   at the first keyframe FINE_SEC on instead of TARGET_SEG_SEC
//   g   every FINE_SEC, wherever the source has its keyframes: only where EVERY rendition
//       is an encode, which puts a keyframe on the first frame at or after each of them
//       (forced, below). So a boundary may be up to one frame late (Apple's authoring rule
//       8.1 allows that), and the same one whoever makes it. The last one stands before the
//       source's last keyframe: there is a picture after it for certain.
// A file that cannot keep a finer cut's promise gets the ordinary one (cutKey).
// Off: FINE_CUTS = false.
const FINE_CUTS = true;
const FINE_SEC = 2;
const GRID_TOL_SEC = 0.00002; // (a frame's time in 1/90000 s is off by under 6 us)
const GRID_MAX_SEC = 3 * 3600; // the boundaries are written on ffmpeg's command line: 27 kB for this
const gridTable = (firstSec, lastCueSec, durationSec) => {
  const table = [];
  let start = firstSec;
  while (start < durationSec) {
    let end = (Math.floor(start / FINE_SEC) + 1) * FINE_SEC;
    if (end - start < FINE_SEC / 2) end += FINE_SEC;
    if (end > lastCueSec) end = durationSec;
    table.push({ start, dur: Math.max(0.04, end - start) });
    start = end;
  }
  return table;
};
// The encoder's side of "g": a keyframe at each boundary from `fromSeg` on, in place of one
// wherever the source has one.
const gridKeys = (videoArgs, table, fromSeg) => {
  const out = videoArgs.slice();
  const i = out.indexOf("-force_key_frames");
  if (i >= 0) out[i + 1] = table.slice(fromSeg).map((s) => String(+s.start.toFixed(3))).join(",");
  return out;
};
// The entry of tableFor with another cut's table (kept with it); no cut: itself.
const cutOf = (entry, cut) => {
  if (!entry || !entry.cues || (cut !== "k" && cut !== "g")) return entry;
  const kept = entry.cuts || (entry.cuts = {});
  if (!kept[cut]) {
    const { cues, durationSec } = entry;
    const table = cut === "g" ? gridTable(entry.table[0].start, cues[cues.length - 1], durationSec) : buildTable({ cues: cues.map((t) => ({ t })), durationSec }, FINE_SEC);
    kept[cut] = { ...entry, cuts: null, cut, table, per: Math.max(1, Math.round(table.length / entry.table.length)), lastPlain: entry.table[entry.table.length - 1].start };
  }
  return kept[cut];
};
// Where a resume of a film that is dear to decode (4K) has its picture sooner: ffmpeg decodes
// everything from the keyframe before, up to ten seconds of 4K for two that are shown. So
// the first piece after that keyframe (and after the second a producer reaches back), a few
// seconds before `at`. null: no such place, `at` as it is.
const EASY_BACK_SEC = 8;
const easyStart = (view, at) => {
  if (!view || view.cut !== "g" || !view.cues || !(at > 0)) return null;
  let key = null;
  for (const t of view.cues) { if (t > at) break; key = t; }
  if (key == null) return null;
  const s = view.table.find((x) => x.start >= key + SEEK_BACK_SEC + 0.15);
  return s && s.start > 0 && at - s.start >= 1 && at - s.start <= EASY_BACK_SEC ? s.start : null;
};
// Two versions of a film whose pieces are the same stretches of it (one only touched, or its sound changed).
const sameCut = (a, b) => a.table.length === b.table.length && a.table.every((s, k) => Math.abs(s.start - b.table[k].start) < 0.002);
const cutFromQuery = (q) => (q === "k" || q === "g" ? q : null);
// The cut a new playlist gets. `encoded`: every rendition its player can move to is one.
// `rungs`: there are encodes beside the copy (one of them failed on k: the ordinary cut for
// all, where they can be had, unless they cannot be had there either).
const cutFor = (entry, { encoded = false, rungs = false } = {}) => {
  if (!FINE_CUTS || !entry || !entry.cues) return null;
  if (encoded && entry.durationSec > GRID_MAX_SEC) return null;
  const cut = encoded ? "g" : "k";
  if (declinedReason(cutKey(entry.key, cut))) return null;
  return rungs && !encoded && declinedReason(encKey(cutKey(entry.key, cut))) && !declinedReason(encKey(entry.key)) ? null : cut;
};

// What the file itself weighs per second, from the same index: a cue's offset is
// where its cluster starts, so the bytes between two segment boundaries are
// everything the file holds for that stretch. Peak = the busiest segment, avg = the
// whole film (the last segment has no end offset and is left out of both).
// Boundaries that share a cluster are measured together. For the ladder's BANDWIDTH
// (ladder.js); null when the offsets do not make sense.
const sourceRate = (index, table) => {
  const at = new Map(index.cues.map((c) => [c.t, c.offset]));
  const off = (k) => at.get(table[k].start);
  let peak = 0;
  let from = 0;
  for (let k = 1; k < table.length; k++) {
    const bytes = off(k) - off(from);
    if (!(bytes > 0)) continue;
    peak = Math.max(peak, (bytes * 8) / (table[k].start - table[from].start));
    from = k;
  }
  const last = table.length - 1;
  const span = table[last].start - table[0].start;
  const avg = span > 0 ? ((off(last) - off(0)) * 8) / span : 0;
  return peak > 0 && avg > 0 && peak >= avg ? { avg: Math.round(avg), peak: Math.round(peak) } : null;
};

// Build (or reuse) the segment table for a media source. null = this file cannot be
// served by jit (no keyframe index it can read, or declined earlier).
// `mp4`: an MP4's index may be read too (mp4index.js), asked for by the library's
// routes; a torrent's are MKV-only (an MP4's index is megabytes, often at the far
// end of a file that is still downloading).
// The MAX_TABLES used most recently are kept, and one in-flight read per file serves
// every asker: a table that is dropped makes every viewer's next segment re-read the
// file's index at once.
const MAX_TABLES = 200;
const building = new Map(); // indexKey -> Promise<entry|null>
const tableFor = async (indexKey, readRange, fileSize, { mp4 = false } = {}) => {
  if (declinedReason(indexKey)) return null;
  const hit = tables.get(indexKey);
  if (hit) {
    tables.delete(indexKey);
    tables.set(indexKey, hit);
    return hit;
  }
  if (!readRange) return null;
  const pending = building.get(indexKey);
  if (pending) return pending;
  const p = (async () => {
    let index = await parseMkvIndex(readRange, fileSize);
    if (!index && mp4) index = await parseMp4Index(readRange, fileSize);
    if (!index) return null;
    const table = buildTable(index);
    if (!table || table.length < 2) return null;
    const entry = { key: indexKey, table, durationSec: index.durationSec, avc: !!index.avc, rate: sourceRate(index, table), cues: index.cues.map((c) => c.t).filter((t) => t < index.durationSec) };
    while (tables.size >= MAX_TABLES) tables.delete(tables.keys().next().value);
    tables.set(indexKey, entry);
    return entry;
  })().finally(() => building.delete(indexKey));
  building.set(indexKey, p);
  return p;
};

// fmt: null → MPEG-TS (hls.js); "fmp4" → fragmented MP4 (Apple native HLS: required
// for HEVC, fine for h264). Same table, same producer contract. `start`: where a
// NATIVE player should begin (EXT-X-START), see playlistStart.
const playlistText = (entry, suffix, fmt, { start = null } = {}) => {
  const target = Math.ceil(Math.max(...entry.table.map((s) => s.dur)));
  const lines = [
    "#EXTM3U",
    `#EXT-X-VERSION:${fmt === "fmp4" ? 7 : 3}`,
    `#EXT-X-TARGETDURATION:${target}`,
    "#EXT-X-MEDIA-SEQUENCE:0",
    "#EXT-X-PLAYLIST-TYPE:VOD",
    "#EXT-X-INDEPENDENT-SEGMENTS",
  ];
  if (Number.isFinite(start) && start > 0 && (!(entry.durationSec > 0) || start < entry.durationSec)) {
    lines.push(`#EXT-X-START:TIME-OFFSET=${start.toFixed(3)},PRECISE=YES`);
  }
  if (fmt === "fmp4") lines.push(`#EXT-X-MAP:URI="init.mp4${suffix}"`);
  const ext = fmt === "fmp4" ? "m4s" : "ts";
  entry.table.forEach((s, i) => {
    lines.push(`#EXTINF:${s.dur.toFixed(6)},`);
    lines.push(`seg${String(i).padStart(5, "0")}.${ext}${suffix}`);
  });
  lines.push("#EXT-X-ENDLIST");
  return lines.join("\n") + "\n";
};

// THE NATIVE PLAYER'S START POINT. An iPhone plays HLS itself (AVPlayer) and begins
// at the TOP of the film: the player's seek to the resume point can only be made at
// loadedmetadata (3.9 s to the first frame against 0.9 s). So the player names where
// it begins (?start=<s>) and the playlist says so (EXT-X-START).
// Bounded: only until `until` (seconds since the epoch; the player sets a few
// minutes), and never for an Apple TV: AirPlay puts the receiver at the phone's
// position itself (js/airplay.js). PURE: null = no EXT-X-START.
const START_MAX_AHEAD_SEC = 15 * 60; // an `until` further off than this is not believed
const playlistStart = (query = {}, { ua = "", nowSec = Date.now() / 1000, durationSec = 0 } = {}) => {
  const s = String(query.start == null ? "" : query.start);
  if (!/^\d{1,6}(\.\d{1,3})?$/.test(s)) return null;
  const start = parseFloat(s);
  if (!(start > 0.5) || (durationSec > 0 && start >= durationSec - 1)) return null;
  const until = Number(query.until);
  if (!Number.isFinite(until) || until < nowSec || until > nowSec + START_MAX_AHEAD_SEC) return null;
  if (/Apple ?TV|AppleTV/i.test(String(ua || ""))) return null;
  return start;
};

const extOf = (fmt) => (fmt === "fmp4" ? "m4s" : "ts");
const segPath = (dir, k, fmt) => path.join(dir, `seg${String(k).padStart(5, "0")}.${extOf(fmt)}`);
const gopPath = (run, i) => path.join(run.pdir, `g${String(i).padStart(6, "0")}.${extOf(run.fmt)}`);

// ---------- the producer's command line ----------
// An encode begins its pictures a quarter of a second before the wanted one, not the whole
// second its sound needs: what lies between would be tone mapped and encoded, and thrown away.
// (Not at the picture itself: ffmpeg would write it into the file the early sound opened.)
const ENC_LEAD_IN_SEC = 0.25;
const leadIn = (videoArgs, startSec) => {
  const out = videoArgs.slice();
  const i = out.indexOf("-vf");
  if (startSec != null && i >= 0) out[i + 1] = `trim=start=${(startSec - ENC_LEAD_IN_SEC).toFixed(3)},${out[i + 1]}`;
  return out;
};
const ownHeaders = (avc, input) => !!avc && !input.enc && input.fmt !== "fmp4";
const producerArgs = (run, input, startSec) => [
  // verbose: the segment muxer announces each file it opens together with the
  // timestamp of the keyframe that opened it, the earliest moment a boundary can be
  // known. (Its segment list, on stdout, says the same once the file is finished;
  // either is enough, see onOpened/onClosed.)
  "-v", "verbose", "-nostats",
  // Input seek to BEFORE the wanted keyframe: the demuxer lands on an earlier keyframe
  // (ffmpeg also backs off 3/23s when a stream has B-frames), and the first GOPs it
  // emits are a pre-roll this module throws away: the exact start is found by
  // timestamp, never assumed. The seek is ACCURATE for the audio: sound before the -ss
  // point is dropped before it reaches the encoder, and what remains starts a full
  // second ahead of the keyframe, more than any reorder delay, so the wanted segment
  // gets exactly the audio a producer running from the top would have put in it.
  ...(startSec != null ? ["-ss", (startSec - SEEK_BACK_SEC).toFixed(3)] : []),
  // a rendition made on the graphics card decodes there too (hwenc.js)
  ...(input.enc && input.enc.inputArgs ? input.enc.inputArgs : []),
  ...input.extra,
  "-i", input.url,
  // `audio`: which of the file's audio tracks (0 = the first, as always)
  "-map", "0:v:0", "-map", `0:a:${input.audio > 0 ? input.audio : 0}?`,
  ...(input.enc
    // An ENCODED rendition of the quality ladder (ladder.js): the encoder is forced onto
    // the source's own keyframes and timestamps, so everything below is the same
    // contract as for the copy.
    ? leadIn(run.cut === "g" ? gridKeys(input.enc.videoArgs, run.table, run.fromSeg) : input.enc.videoArgs, startSec)
    : [
        "-c:v", "copy",
        // Apple requires the hvc1 sample tag for HEVC-in-fMP4 (ffmpeg's default hev1 gives a
        // black screen).
        ...(input.vtagHvc1 ? ["-tag:v", "hvc1"] : []),
        ...(ownHeaders(run.avc, input) ? require("./tsheaders") : []),
      ]),
  // The sound (media/sound.js): the route's plan (`input.sound`: the film's own
  // channels for a device that takes them, 192k per pair); without one (the torrent
  // side) stereo.
  ...(input.sound ? sound.args(input.sound) : ["-c:a", "aac", "-ac", "2", "-b:a", input.enc ? input.enc.audioRate : `${COPY_AUDIO_KBPS}k`]),
  "-af", "volume=4dB,alimiter=limit=0.7:level=disabled:latency=true",
  "-muxdelay", "0", "-muxpreload", "0",
  // Movie time rides through, plus the same constant on every producer; with
  // the constant no timestamp is ever negative, so nothing may "fix" them.
  "-copyts", "-output_ts_offset", String(TS_OFFSET_SEC), "-avoid_negative_ts", "disabled",
  "-f", "segment",
  "-segment_time", "0.001", // any keyframe is "due": one file per GOP
  ...(run.fmt === "fmp4"
    ? [
        "-segment_format", "mp4",
        // frag_custom: one moof+mdat per GOP file (flushed when the file is closed);
        // empty_moov: the init is written before any packet, so it cannot depend on where
        // this producer starts; frag_discont + use_editlist=0: tfdt is the packet's real
        // DTS, no edit list.
        "-segment_format_options",
        "movflags=+frag_custom+empty_moov+default_base_moof+frag_discont:use_editlist=0:video_track_timescale=90000:avoid_negative_ts=disabled",
        "-segment_header_filename", path.join(run.pdir, "init.mp4"),
      ]
    // one muxer across all files: continuity counters run on, and PAT/PMT
    // are re-sent at the head of every file
    : ["-segment_format", "mpegts", "-individual_header_trailer", "0"]),
  "-segment_list", "pipe:1", "-segment_list_type", "csv",
  path.join(run.pdir, `g%06d.${extOf(run.fmt)}`),
];

// The muxer's "file opened" line carries the opening packet's pts in the stream's
// time base: 1/90000 for MPEG-TS, and for MP4 because we ask for it. Trusted only
// while the line's own two renderings of the time agree, and (below) only until a
// segment-list entry ever contradicts one.
let openLineTrusted = true;
const OPEN_RE = /segment:'.*g(\d{6})\.(?:ts|m4s)' starts with packet stream:(\d+) pts:(-?\d+) pts_time:(\S+)/;
const parseOpenLine = (line) => {
  const m = OPEN_RE.exec(line);
  if (!m) return null;
  const idx = parseInt(m[1], 10);
  let start = null;
  if (openLineTrusted && m[2] === "0") {
    const sec = parseInt(m[3], 10) / 90000;
    const approx = parseFloat(m[4]);
    // pts_time is printed with 6 significant digits
    if (Number.isFinite(approx) && Math.abs(sec - approx) <= Math.max(0.002, Math.abs(approx) * 2e-5)) {
      start = sec - TS_OFFSET_SEC;
    }
  }
  return { idx, start };
};
// "g000012.ts,123.456000,129.462000"
const LIST_RE = /^g(\d{6})\.(?:ts|m4s),(-?[\d.]+),(-?[\d.]+)/;
const parseListLine = (line) => {
  const m = LIST_RE.exec(line);
  if (!m) return null;
  return { idx: parseInt(m[1], 10), start: parseFloat(m[2]) - TS_OFFSET_SEC };
};

// ---------- grouping GOP files into segments ----------
// Pure decision step: given what is known about a run's GOP files, which segment (if
// any) can be published next?
//   { wait: true }   not enough is known yet
//   { fail: "…" }    the table disagrees with the file
//   { seg: k, members: [gop indexes], drop: [pre-roll gop indexes] }
const nextSegment = (table, run) => {
  // (a grid's boundary is the first frame there is from it on, never one before it)
  const grid = run.cut === "g";
  const TOL = grid ? GRID_TOL_SEC : BOUNDARY_TOL_SEC;
  const maxBridge = MAX_BRIDGE * (run.per || 1);
  const k = run.nextSeg;
  if (k >= table.length) return { wait: true };
  const lo = table[k].start;
  const hi = k + 1 < table.length ? table[k + 1].start : Infinity;
  const members = [];
  const drop = [];
  let closer = null;
  for (let i = run.cursor; i < run.gops.length; i++) {
    const g = run.gops[i];
    if (!g) break; // a file we have not heard about yet: nothing after it counts
    if (g.start == null) {
      // A run's first file opens on whatever the seek landed on and nobody reports where
      // that was: pre-roll. Any later file opens on a keyframe whose time is on its way
      // (the segment list): wait for it.
      if (i > 0) break;
      drop.push(i);
      continue;
    }
    if (g.start < lo - TOL) {
      if (members.length) return { fail: `GOP file ${i} runs backwards (${g.start}s)` };
      drop.push(i); // pre-roll
      continue;
    }
    if (g.start >= hi - TOL) { closer = g; break; }
    members.push(i);
  }
  // The segment is complete once a GOP that belongs to a LATER segment has
  // been opened (every file before it is closed by then) or the film ended.
  if (!closer && !run.ended) return { wait: true };
  const at = (t) => `${t.toFixed(3)}s`;
  // (backoff: the keyframe this run should have started on is missing, a damaged
  // stretch the demuxer skipped; a run started one segment earlier meets it from
  // before, where the rule below applies)
  if (!members.length) return { fail: `segment ${k}: no keyframe at its declared start ${at(lo)}`, backoff: k };
  const first = run.gops[members[0]].start;
  if (Math.abs(first - lo) > TOL && !grid) {
    return { fail: `segment ${k}: first keyframe at ${at(first)}, playlist says ${at(lo)}`, backoff: k };
  }
  if (closer && closer.start - hi > TOL && !(grid && (k + 2 >= table.length || closer.start < table[k + 2].start - TOL))) {
    // A DAMAGED STRETCH. The index names a keyframe the demuxer never delivered (a
    // corrupt cluster). When the next keyframe it DOES deliver is itself a declared
    // boundary, segment k simply runs on to it, and the declared segments in between get
    // the same bytes: a player that asks for them finds media it already has. When that
    // keyframe is not a declared boundary either, segment k takes every GOP up to the
    // first one that is (or to the end of the film).
    const isBoundary = (t) => {
      let lo2 = k + 1;
      let hi2 = table.length - 1;
      while (lo2 < hi2) { const mid = (lo2 + hi2 + 1) >> 1; if (table[mid].start <= t + TOL) lo2 = mid; else hi2 = mid - 1; }
      return grid || Math.abs(table[lo2].start - t) <= TOL ? lo2 : -1;
    };
    const ext = members.slice();
    let j = -1;
    let i = run.gops.indexOf(closer);
    for (; i < run.gops.length; i++) {
      const g = run.gops[i];
      if (!g || g.start == null) break;
      j = isBoundary(g.start);
      if (j > k) break;
      ext.push(i);
      j = -1;
    }
    if (j < 0 && !(run.ended && i >= run.gops.length)) {
      if (i < run.gops.length || !run.ended) return { wait: true }; // the next true boundary is still to come
    }
    const end = j > k ? j : table.length;
    // (to the end of the film only for the last segment or two — a whole
    // tail with no true boundary is an index that does not describe the file)
    if (j <= k && end - k - 1 > (run.per || 1)) return { fail: `segment ${k + 1}: next keyframe at ${at(closer.start)}, playlist says ${at(hi)}, and no later boundary is true` };
    const alias = [];
    for (let m = k + 1; m < end; m++) alias.push(m);
    if (alias.length > maxBridge) return { fail: `segment ${k + 1}: next keyframe at ${at(closer.start)}, playlist says ${at(hi)} (and none of the next ${maxBridge} boundaries either)` };
    return { seg: k, members: ext, drop, alias, damaged: `no keyframe at ${at(hi)}; the next one the file gives is ${at(closer.start)}${j > k ? `, the next declared one ${at(table[j].start)}` : ", none before the end"}` };
  }
  if (!closer && k + 1 < table.length) {
    const fail = `the video ends inside segment ${k}; the playlist promised ${table.length}`;
    // (a finer cut has boundaries after the ordinary one's last: a film whose picture ends among
    // those is one the ordinary cut plays, so the rest is this segment again)
    const tail = run.lastPlain != null && run.gops[members[members.length - 1]].start >= run.lastPlain - TOL
      ? { seg: k, members, drop, alias: table.slice(k + 1).map((_, i) => k + 1 + i), damaged: fail } : null;
    return { fail, short: true, seg: k, tail };
  }
  return { seg: k, members, drop };
};

const wake = (job) => {
  const w = [...job.waiters];
  job.waiters.clear();
  for (const fn of w) fn();
};

// ---------- producers: more than one reader in a film ----------
// With one producer per job (one rendition of one source), two people far apart in
// the same film would re-aim it away from each other on every request. So a job has
// a short LIST of producers:
//  • one that somebody is waiting on is never taken away;
//  • who it "belongs" to is read from the requests: a reader is a run of
//    requests moving along the film (job.readers), a producer is IN USE while a
//    reader was seen in its range in the last CLAIM_MS, and its LEAD is how far
//    it has got past that reader;
//  • a request no producer covers takes, in this order (plan): a producer nobody
//    reads; a new one, when the job has two live readers and there is room; one
//    far enough ahead of its reader; any nobody is waiting on, while nothing
//    says there are two readers; a new one when there is room. Else it waits,
//    for BUSY_WAIT_MS at most, then the route says 503.
// "Two live readers" takes requests going BACK to a reader that was left for another
// one, twice (A, B, A, B), which one player seeking does not produce.
// Bounds: MAX_PRODUCERS_PER_JOB per rendition, and MAX_EXTRA_PRODUCERS second and
// third producers of copies across the server; encoders: below.
const MAX_PRODUCERS_PER_JOB = 3;
const MAX_EXTRA_PRODUCERS = 4;
const CLAIM_MS = 20000; // a playing reader asks at least once per segment
const READER_TTL_MS = 60000;
const READER_NEAR = 4; // a request this close ahead of a reader is that reader
const STEAL_LEAD = 8; // segments ahead of its reader (~50s of film)
const CONTEND_MS = 60000;
const BUSY_WAIT_MS = 15000; // under a player's own segment timeout

// A producer is its run (see startProducer); job.producers are the live ones.
const stopRun = (job, run) => {
  run.stopped = true;
  const i = job.producers.indexOf(run);
  if (i >= 0) job.producers.splice(i, 1);
  const proc = run.proc;
  run.proc = null;
  if (proc) require("../lib/children").killNow(proc); // (a yielded one dies at once — lib/children.js)
};
const stopProducers = (job) => { for (const run of [...job.producers]) stopRun(job, run); };

// The first of a producer's segments that is on disk or coming (trimBehind takes them from behind).
const firstOf = (run) => Math.max(run.fromSeg, run.gone || 0);
// "Covered" means the producer will deliver k IMMINENTLY (at most a few segments
// past the last one it decided), not merely someday: waiting for a distant k would
// mean producing, and for torrents DOWNLOADING, everything between. The write head
// is the producer's own: segments an earlier producer left further along say nothing
// about how soon this one arrives.
// (the counts here are in segments of the ordinary cut: a finer one has `per` to each)
// (and what it was started for, however much earlier it had to begin: startFrom)
const coversRun = (run, k) => k >= firstOf(run) && (k - run.nextSeg < COVER_AHEAD * (run.per || 1) || k <= run.asked);
const covering = (job, k) => job.producers.find((run) => coversRun(run, k)) || null;
// Is somebody waiting, right now, on a segment this producer is about to make? A
// request whose client has already hung up (a seek's abandoned one) waits on
// nothing: the seek's new request may take over its producer instead of starting a
// second encoder beside it.
const waitedOn = (job, run) => job.wanted.some((k, i) => coversRun(run, k) && !(job.wantedGone && typeof job.wantedGone[i] === "function" && job.wantedGone[i]()));

// A request for segment k: move the reader it continues, or note a new one. `viewer`: whose it
// is (noteViewer), when that is known: a person who jumps has LEFT where they were (`left`), and
// what is made for that spot is nobody's from then on, unless somebody else reads there too
// (`who`). Without it nobody can tell one person looking for a scene from two people.
const OWN_RETURNS = 6; // …but going back and forth this often in 40 s: two players under one name after all
const noteReader = (job, k, now, viewer = null) => {
  job.readers = job.readers.filter((r) => now - r.at < READER_TTL_MS);
  let hit = null;
  for (const r of job.readers) {
    const d = k - r.seg;
    if (d >= -2 && d <= READER_NEAR * (job.per || 1) && (!hit || Math.abs(d) < Math.abs(k - hit.seg))) hit = r;
  }
  // Where this reader's viewer is WATCHING, estimated for lib/startfirst.js (how much
  // film is made beyond it): from the END of the first segment it asked for, at the
  // time of asking, moving at real time. It can only run ahead of the real playhead
  // (the viewer starts somewhere inside that segment, after it has arrived, and stands
  // still when it pauses or stalls), so the film "made beyond it" is never overstated.
  // A request that skips forward moves it on.
  // `got`: it has been given a segment since (nothing yet = a first segment being
  // waited for: a start, a seek, a resume, another rung).
  const endOf = (i) => { const t = job.table && job.table[i]; return t ? t.start + (t.dur || 0) : 0; };
  if (!hit) {
    hit = { seg: k, at: now, anchorSec: endOf(k), anchorAt: now, got: false };
    job.readers.push(hit);
    // (more than eight: the one heard from longest ago, not the one that came first)
    if (job.readers.length > 8) job.readers.splice(job.readers.reduce((o, r, i, all) => (r.at < all[o].at ? i : o), 0), 1);
  } else {
    if (k >= hit.seg + 2) {
      const was = hit.anchorSec + (now - hit.anchorAt) / 1000;
      hit.anchorSec = Math.max(was, endOf(k));
      hit.anchorAt = now;
      hit.got = false;
    }
    // back at a reader that was left for another one, and recently: twice
    // in a row and these are two players, not one that is seeking
    if (job.lastReader && job.lastReader !== hit && now - hit.at < CLAIM_MS) {
      const own = !!hit.left;
      if (!own || Math.abs(k - job.lastReader.seg) > READER_NEAR * (job.per || 1)) { // (reading on up to one's own old spot is no return)
        const list = own ? job.ownReturns : job.returns;
        while (list.length && now - list[0] >= 2 * CLAIM_MS) list.shift();
        list.push(now);
        if (list.length >= (own ? OWN_RETURNS : 2)) job.contendedAt = now;
        if (list.length >= OWN_RETURNS && own) job.twoAsOne = now;
      }
    }
    hit.seg = k;
    hit.at = now;
  }
  hit.left = false;
  if (viewer) {
    (hit.who = hit.who || new Set()).add(viewer);
    const one = !(now - job.twoAsOne < CONTEND_MS);
    for (const r of job.readers) if (r !== hit && r.who && r.who.delete(viewer) && !r.who.size) r.left = one;
  }
  job.lastReader = hit;
  return hit;
};
const contended = (job, now) => now - job.contendedAt < CONTEND_MS;

// Who reads a producer's output: readers inside its range, or up to a resume-ahead's
// distance behind where it started. `at`: when one was last seen (0 = never);
// `lead`: segments decided past the furthest of them.
const usage = (job, run, now) => {
  let at = 0;
  let seg = null;
  for (const r of job.readers) {
    if (r.left || now - r.at >= READER_TTL_MS) continue;
    if (r.seg < run.fromSeg - leadMin(job) - 1 || r.seg - run.nextSeg >= COVER_AHEAD * (run.per || 1)) continue;
    at = Math.max(at, r.at);
    seg = seg == null ? r.seg : Math.max(seg, r.seg);
  }
  return { at, lead: run.nextSeg - 1 - (seg != null ? seg : run.fromSeg) };
};
// How much film (s) a producer has made beyond where its readers' viewers are
// watching (noteReader's estimate, which only errs low): the least over the readers
// in its range. -Infinity when it cannot be said safely: it has made nothing yet,
// nobody reads it, or one of its readers is still waiting for its first segment.
// lib/startfirst.js holds an encoder only with two segments' worth of this.
const aheadOf = (job, run, now) => {
  if (run.stopped || !run.proc || run.warm != null || !(run.nextSeg > run.fromSeg)) return -Infinity;
  const t = job.table && job.table[run.nextSeg - 1];
  if (!t) return -Infinity;
  const madeEnd = t.start + (t.dur || 0);
  let min = Infinity;
  for (const r of job.readers) {
    if (r.left || now - r.at >= READER_TTL_MS) continue;
    if (r.seg < run.fromSeg - leadMin(job) - 1 || r.seg - run.nextSeg >= COVER_AHEAD * (run.per || 1)) continue;
    if (!r.got || !Number.isFinite(r.anchorSec) || !Number.isFinite(r.anchorAt)) return -Infinity;
    min = Math.min(min, madeEnd - (r.anchorSec + (now - r.anchorAt) / 1000));
  }
  return min === Infinity ? -Infinity : min;
};

// Pure: what a request for a segment NO producer covers should do.
//   { spawn: true }   start a producer for it (beside the others, if any)
//   { steal: run }    stop that producer and start one here in its place
//   { wait: true }    every producer is somebody's, and there is no room
// `room`: may this job have one more producer (the caller's caps). `polite`: a
// look-ahead, not a viewer waiting: only what costs nobody.
const plan = (job, now, { room = false, polite = false } = {}) => {
  const live = job.producers;
  if (!live.length) return { spawn: true };
  const free = live
    .filter((run) => !waitedOn(job, run))
    .map((run) => ({ run, ...usage(job, run, now) }))
    .sort((a, b) => a.at - b.at); // the one read longest ago first
  const unread = free.find((f) => now - f.at >= CLAIM_MS);
  if (unread) return { steal: unread.run };
  const two = contended(job, now);
  if (two && room) return { spawn: true };
  const ahead = free.find((f) => f.lead >= STEAL_LEAD * (job.per || 1));
  if (ahead) return { steal: ahead.run };
  // nothing says there are two readers: this is the one viewer, seeking
  if (!polite && !two && free.length) return { steal: free[0].run };
  if (room) return { spawn: true };
  return { wait: true };
};

// Second and third producers of copies, across the server.
const extraCount = () => {
  let n = 0;
  for (const j of jobs.values()) if (!j.enc && j.producers.length > 1) n += j.producers.length - 1;
  return n;
};

// Producers beyond a job's first that no reader has been near for READER_TTL_MS (the
// viewer left, paused for long, or sought away): pure, the reaper stops them. The
// most recently read one always stays.
const reapable = (job, now) => {
  if (job.producers.length < 2) return [];
  const ranked = job.producers
    .map((run) => ({ run, at: usage(job, run, now).at }))
    .sort((a, b) => b.at - a.at);
  return ranked.slice(1).filter((f) => f.at === 0 && !waitedOn(job, f.run)).map((f) => f.run);
};

// ---------- encoded renditions: how many, and for how long ----------
// A copy producer is cheap (the disk's speed). An ENCODING one is a libx264 process,
// and the machine serves other people:
//  • encoders across the whole server stay inside the machine's budget
//    (encbudget.js). A lower rung under a copy is a courtesy to a slow line, so
//    it never takes the LAST slot; the top rung of a device that cannot decode
//    the file (`essential`) may. The same goes for a SECOND encoder of one
//    rendition.
//  • of the SAME title's other renditions, the one nobody is waiting on is the
//    level the player just left, and is parked (its finished segments stay).
//    One still being waited on is let finish: a title may briefly hold two.
//  • an encoder ENC_LEAD_MAX segments ahead of the last one its reader asked for
//    is parked too, and resumed as its reader gets within ENC_LEAD_MIN of the
//    end of what is made.
const budget = require("./encbudget");
// What one of a job's encoders counts as (set from its input when the first
// one is asked for; "one standard transcode" until then).
const costOfJob = (j) => (j && j.cost > 0 ? j.cost : budget.unit());
const ENC_LEAD_MAX = 20; // ~2 minutes of film
const ENC_LEAD_MIN = 5;
// A COPY left alone writes the whole film into the cache at 20x real time (~140 MB a
// minute per stream, slowing every store's fsync). It is parked the same way,
// further ahead (it restarts in about a second), and resumed in time.
const COPY_LEAD_MAX = 40; // ~4 minutes of film
const COPY_LEAD_MIN = 10;
const leadMax = (job) => (job.enc ? ENC_LEAD_MAX : COPY_LEAD_MAX) * (job.per || 1);
const leadMin = (job) => (job.enc ? ENC_LEAD_MIN : COPY_LEAD_MIN) * (job.per || 1);
const encodeCount = (except = null) => {
  let n = 0;
  for (const j of jobs.values()) if (j.enc && j !== except) n += j.producers.length;
  return n;
};
// …and those that go on beside a new encoder, of `title` or of somebody else's (the rest is parked
// for it: admitEncode).
const encodesBeside = (title = null, now = Date.now()) => {
  let n = 0;
  for (const j of jobs.values()) if (j.enc && (j.title === title ? j.waiting > 0 : !abandoned(j, now) && !speculative(j))) n += j.producers.length;
  return n;
};
// What is being encoded outside jit, in the budget's units: the single-rendition and
// torrent transcodes, which register themselves as viewer work (cpuwork.js
// viewer.load: an encoder asleep far ahead of its reader, or one whose viewer has
// gone, is not counted). A lazy require: the tests load this module alone, and
// replace this.
let outsideEncodes = () => {
  try { return require("./cpuwork").viewer.load((v) => v.kind !== "ladder"); } catch { return 0; }
};
// Stop every encoder of a rendition (what it made stays).
const park = (dir, job, why) => {
  if (!job.producers.length) return;
  console.log(`[jit] parked ${path.basename(dir)} (${why})`);
  stopProducers(job);
  wake(job);
};
// An encoder of ANOTHER title that nobody has asked anything of for ABANDONED_MS,
// and nobody is waiting on: its viewer went away. It counts against no one, and is
// parked when the slot is wanted (what it made stays; a viewer who comes back
// restarts it). Otherwise it would hold its slot for minutes while the NEXT title is
// refused its lighter renditions.
const ABANDONED_MS = 20000; // a playing reader asks at least once per segment (CLAIM_MS)
const abandoned = (j, now) => !(j.waiting > 0) && now - (j.lastAccess || 0) > ABANDONED_MS;
// A job whose every producer is a warm-up nobody has come for (warmSegment):
// speculative work. It holds no slot against anyone.
const speculative = (j) => !(j.waiting > 0) && j.producers.length > 0 && j.producers.every((r) => r.warm != null);
// An encoder somebody is watching registers as viewer work (cpuwork.js), with how to
// tell that its viewer has gone (`idle`: abandoned, above) and how to stop it then
// (`reclaim`), for the other transcoders that count the same registry.
const asViewer = (dir, job, run, proc) => {
  try {
    run.viewer = require("./cpuwork").viewer.track(proc, {
      kind: "ladder", label: path.basename(dir), cost: run.cost, memMb: run.memMb,
      encoder: run.encoder || null, why: run.encWhy || null,
      idle: () => abandoned(job, Date.now()),
      reclaim: () => park(dir, job, "nobody has asked for it lately, and another viewer needs the encoder"),
    });
  } catch {}
};
// A viewer has come for what a warm-up was making: from here it is an ordinary
// producer, with no bound, and (an encoder) registered as viewer work, back at
// normal priority until the segment being waited for is out, where the OS lets a
// priority be raised.
const promote = (dir, job, run) => {
  if (run.warm == null) return;
  run.warm = null;
  if (!run.spec) return;
  const spec = run.spec;
  run.spec = null;
  try { spec.release(); } catch {}
  if (!run.proc || run.stopped) return;
  if (run.sfHeld) run.yielding = false; // (held — lib/startfirst.js: letting go puts back NORMAL)
  else { try { os.setPriority(run.proc.pid, os.constants.priority.PRIORITY_NORMAL); run.yielding = false; } catch {} }
  asViewer(dir, job, run, run.proc);
};
// Encoders running for OTHER titles (and outside jit), and for this title's other
// renditions: those someone is waiting on (`waited`), and those nobody is (`idle`,
// the jobs). `left`: other titles' abandoned encoders, and warm-ups nobody came for:
// not counted, parked on admission. (`others` and `waited` are in the budget's
// units.)
const encodeCensus = (title, except, now = Date.now()) => {
  let others = outsideEncodes();
  let waited = 0;
  const idle = [];
  const left = [];
  for (const [d, j] of jobs) {
    if (!j.enc || !j.producers.length || j === except) continue;
    if (j.title !== title) {
      if (abandoned(j, now) || speculative(j)) left.push([d, j]);
      else others += j.producers.length * costOfJob(j);
    } else if (j.waiting > 0) waited += j.producers.length * costOfJob(j);
    else idle.push([d, j]);
  }
  return { others, waited, idle, left };
};
// Could this job start an encoder now? `replacing`: one of its own that would be
// stopped for it. Nothing is changed by asking.
// One more encoder of a rendition that already has one must fit beside everything; a
// rendition's first must fit beside the OTHER titles (within the courtesy limit when
// it is one) and, with its own title's waited-on renditions, within the whole
// budget. An encode with nothing else running is always allowed (encbudget.admit).
const encodeAdmission = (job, essential, replacing = null) => {
  const c = encodeCensus(job.title, job);
  const cost = costOfJob(job);
  const memMb = job.memMb || 0;
  const own = (job.producers.length - (replacing ? 1 : 0)) * cost;
  // on the graphics card: a session of the card's must be free as well
  if (job.hw) {
    let hwenc = null;
    try { hwenc = require("./hwenc"); } catch {}
    if (hwenc && hwenc.busy() - (replacing ? 1 : 0) >= hwenc.capacity()) return { ok: false, idle: c.idle, left: c.left, why: "no session of the graphics card is free" };
  }
  let a;
  if (own > 0) {
    a = budget.admit({ cost, memMb, running: c.others + c.waited + own, essential, replacing: !!replacing });
  } else {
    a = budget.admit({ cost, memMb, running: c.others, essential, replacing: !!replacing });
    if (a.ok) a = budget.admit({ cost, memMb, running: c.others + c.waited, essential: true, replacing: !!replacing });
  }
  return { ok: a.ok, idle: c.idle, left: c.left, why: a.why };
};
// May this job start (or restart) an encoder now? Parks the renditions of its own
// title that nobody is waiting on. Records a refusal so the route can say "busy".
const admitEncode = (job, essential, replacing = null, polite = false) => {
  const a = encodeAdmission(job, essential, replacing);
  if (!a.ok) {
    if (polite) return false; // (a look-ahead: nobody was told no)
    job.refusedAt = Date.now();
    try { require("../lib/signals").hit("no-encoder", "rendition"); } catch {} // the healer counts these (a 503 follows)
    return false;
  }
  for (const [d, j] of a.idle) park(d, j, "its viewer moved to another rendition");
  for (const [d, j] of a.left) park(d, j, speculative(j) ? "a warm-up nobody came for, and a viewer needs the encoder" : "nobody has asked for it lately, and another title needs the encoder");
  return true;
};
// Would a new encoder be admitted right now? (the routes ask before they offer or
// serve an encoded rendition; nothing is parked by asking) `cost`: what the
// rendition asked about would cost; without it, one standard transcode. `leaving`: asked by a viewer
// who is mostly about to leave this title's other rendition, so beside that it counts as one standard
// transcode at the most (a 4K film has no room beside itself).
const encodeRoom = (title, essential, cost = 0, leaving = false) => {
  const c = encodeCensus(title, null);
  const unit = budget.unit();
  const k = cost > 0 ? cost : unit;
  return budget.admit({ cost: k, running: c.others, essential }).ok
    && budget.admit({ cost: leaving ? Math.min(k, unit) : k, running: c.others + c.waited, essential: true }).ok;
};
// The same question, asked for a little while: an encoder that is about to be parked
// frees its room within seconds, and a person pressing Play is better served by a
// short wait than by "busy". True as soon as there is room, false after `ms`.
const encodeRoomSoon = async (title, essential, cost = 0, ms = 7000) => {
  const until = Date.now() + ms;
  for (;;) {
    if (encodeRoom(title, essential, cost)) return true;
    if (Date.now() >= until || budget.overloaded()) return false;
    await new Promise((r) => setTimeout(r, 250));
  }
};
// For the admin page and the healer: what jit is encoding.
const encodeLoad = () => {
  let count = 0;
  let cost = 0;
  for (const j of jobs.values()) if (j.enc) { count += j.producers.length; cost += j.producers.length * costOfJob(j); }
  return { count, cost: Math.round(cost * 100) / 100 };
};

const BROKEN_RETRY_MS = 10 * 1000;
const MAX_BRIDGE = 10; // declared segments one damaged stretch may share, or a run begin before the one asked for (about a minute)
const MAX_BRIDGES_PER_JOB = 5; // damaged stretches one rendition may bridge before the file is declined
const failJob = (dir, job, why, declineFile) => {
  if (job.broken) return;
  job.broken = why;
  job.brokenAt = Date.now();
  // (a lighter rendition or a finer cut refused is no news for the owner: the film plays as before)
  if (declineFile && job.key !== job.title) console.log(`[jit] ${path.basename(dir)}: ${why} — declining this rendition of it`);
  else console.error(`[jit] ${path.basename(dir)}: ${why}${declineFile ? " — declining this file" : ""}`);
  if (declineFile) decline(job.key, why);
  stopProducers(job);
  wake(job);
};

const renameRetry = async (from, to) => {
  for (let n = 0; ; n++) {
    try { return await fs.promises.rename(from, to); } catch (err) {
      // a scanner or indexer briefly holding the file (Windows)…
      if (n >= 5 || !joinfiles.held(err)) throw err;
      // …or another producer of this job put the same segment there first
      if (fs.existsSync(to)) throw err;
      await new Promise((r) => setTimeout(r, 40 * (n + 1)));
    }
  }
};
const unlinkQuiet = (f) => fs.promises.unlink(f).catch(() => {});
// Give `from` its public name. Losing a race for the name is not a failure: two
// producers of one job can reach the same segment, and a published file is never
// replaced.
// Held for longer by a program that lets it be read but not moved (Windows): a copy goes there.
const moveInto = async (from, final, copied = false) => {
  if (fs.existsSync(final)) return unlinkQuiet(from);
  try {
    await renameRetry(from, final);
  } catch (err) {
    if (!fs.existsSync(final)) {
      if (copied || !joinfiles.held(err)) throw err;
      await fs.promises.copyFile(from, `${from}.part`);
      await moveInto(`${from}.part`, final, true);
    }
    await unlinkQuiet(from);
  }
};

// ---------- what a rendition dir already holds ----------
// An idle job's producers stop and its PUBLISHED segments stay, under a manifest
// (MADE) saying what made them: the table rule (ALGO), ffmpeg itself, and for an
// encode the exact encoder arguments (sigOf). A later job for the same dir keeps
// them only when its own are the same, checked before its first segment is served
// (checkKept): tone mapping and the graphics card are decided per job. Producer
// scratch (p*/, *.part) is never kept. What is kept is bounded (sweepDisk).
const MADE = ".made";
const crypto = require("crypto");
let ffmpegStamp = null;
const ffmpegId = () => {
  if (ffmpegStamp == null) {
    try { const st = fs.statSync(config.FFMPEG); ffmpegStamp = `${st.size}-${Math.floor(st.mtimeMs)}`; } catch { ffmpegStamp = ""; }
  }
  return ffmpegStamp;
};
const sigOf = (input, avc) => {
  const what = input && input.enc
    ? ["enc", input.enc.inputArgs || null, input.enc.videoArgs, input.enc.audioRate]
    : ["copy", !!(input && input.vtagHvc1), ...(input && ownHeaders(avc, input) ? ["headers"] : [])];
  // (the film's own channels — sound.js — are part of what made a dir; the
  // stereo plan is what every dir always held and leaves the signature as it was)
  const snd = input && input.sound && input.sound.tag ? [`snd${input.sound.ch}@${input.sound.kbps}fast`] : [];
  return crypto.createHash("sha1").update(JSON.stringify([ALGO, ffmpegId(), input && input.audio > 0 ? input.audio : 0, ...what, ...snd])).digest("hex").slice(0, 16);
};
const readMade = (dir) => {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, MADE), "utf8"));
    return m && m.algo === ALGO && typeof m.sig === "string" ? m : null;
  } catch { return null; }
};
const writeMade = (dir, sig) => {
  try { fs.writeFileSync(path.join(dir, MADE), JSON.stringify({ algo: ALGO, sig, at: Date.now() })); } catch {}
};
const touchMade = (dir) => {
  const now = new Date();
  try { fs.utimesSync(path.join(dir, MADE), now, now); } catch {}
};
// Move a dir's contents out of the way (a rename: instant) and delete them
// in the background; the dir itself is there again, empty, at once.
const emptyDir = (dir) => {
  removeDir(dir);
  fs.mkdirSync(dir, { recursive: true });
};
// THE POWER FAILED. The system writes a file's bytes up to half a minute after its name, so the
// last pieces before it are there and empty, or zeros: the viewer who goes on from there would be
// sent those, and told to keep them. When the computer was started after the job that made this
// dir, what was written in the last minute goes, and is made again.
const UNSURE_MS = 60 * 1000;
const dropUnsure = (dir, names) => {
  const at = names.filter((f) => /^(seg|init)/.test(f)).map((f) => [f, fs.statSync(path.join(dir, f)).mtimeMs]);
  const last = at.reduce((m, [, t]) => Math.max(m, t), 0);
  for (const [f, t] of at) if (t > last - UNSURE_MS) fs.unlinkSync(path.join(dir, f));
};
// Before a job serves or makes anything: the segments a previous job left
// here are this job's only if they were made the same way.
const checkKept = (dir, job, input) => {
  if (job.made) return;
  const sig = sigOf(input, job.avc);
  if (job.keptSig != null && job.keptSig !== sig) {
    console.log(`[jit] ${path.basename(dir)}: what was kept was made differently - starting it afresh`);
    emptyDir(dir);
  }
  job.keptSig = null;
  job.made = sig;
  writeMade(dir, sig);
};

// Publish segment k from its GOP files: the public name appears only when
// the bytes are complete (rename), so "exists" always means "servable".
const publish = async (dir, job, run, k, members) => {
  const final = segPath(dir, k, run.fmt);
  let left = members.map((i) => gopPath(run, i));
  // (or already published by another producer — same bytes by contract)
  if (!fs.existsSync(final)) {
    const whole = left.length > 1 ? await joinfiles.join(left, `${final}.${run.gen}.part`) : left[0];
    await moveInto(whole, final);
    left = left.filter((f) => f !== whole);
  }
  wake(job); // (whoever waits for it does not wait for the clearing up)
  await Promise.all(left.map(unlinkQuiet));
};

// The fMP4 init: written by ffmpeg before the first GOP file is opened, and
// the same bytes from every producer (no start-dependent edit list).
const publishInit = async (dir, run) => {
  const final = path.join(dir, "init.mp4");
  const mine = path.join(run.pdir, "init.mp4");
  if (fs.existsSync(final)) {
    const [a, b] = await Promise.all([fs.promises.readFile(final), fs.promises.readFile(mine)]);
    if (!a.equals(b)) console.error(`[jit] ${path.basename(dir)}: init.mp4 differs between producers`);
    return;
  }
  const part = `${final}.${run.gen}.part`;
  await fs.promises.copyFile(mine, part);
  await moveInto(part, final);
};

// Something new is known about the run: publish every segment that is now
// decidable, in order.
const advance = (dir, job, run) => {
  if (run.stopped || job.broken) return;
  for (;;) {
    let step = nextSegment(job.table, run);
    if (step.wait) return;
    if (step.fail && step.backoff != null && run.fromSeg === step.backoff && step.backoff > 0) {
      // the run began where the file has no keyframe: begin a segment of the ordinary cut
      // earlier (at most MAX_BRIDGE before the one asked for), where the damaged-stretch
      // rule applies. (Of an encode at most 3, as each run costs its viewer seconds: it is
      // never bridged, below, and what helps it is only a seek that landed too late.)
      const k = run.asked ?? step.backoff;
      const from = Math.max(0, run.fromSeg - (job.per || 1));
      if (k - from <= (job.enc && job.cut !== "g" ? 3 : MAX_BRIDGE) * (job.per || 1)) {
        job.startFrom.set(k, from);
        console.warn(`[jit] ${path.basename(dir)}: ${step.fail} — a damaged stretch? starting from segment ${from} instead`);
        stopRun(job, run);
        return wake(job);
      }
    }
    if (step.fail) {
      // A producer that reached its end inside a segment the table promised more of was
      // cut short (a read error, a busy disk, a file still being written) more often than
      // the index lied: the run stops, and only the SECOND time at the same place is the
      // file declined. A keyframe where the table says there is none is a lie at once.
      if (step.short) {
        const n = (job.shortAt.get(step.seg) || 0) + 1;
        job.shortAt.set(step.seg, n);
        if (n < 2) {
          console.warn(`[jit] ${path.basename(dir)}: ${step.fail} — once; trying again before declining the file`);
          stopRun(job, run);
          return wake(job);
        }
      }
      if (!step.tail) return failJob(dir, job, step.fail, true);
      step = step.tail;
    }
    const { seg, members, drop } = step;
    const alias = step.alias || [];
    // bridged too often: this is not one damaged stretch, the index does not
    // describe the file. (Not on a finer cut: a grid is nobody's index, and on k the first
    // such place has already sent every new start to the ordinary cut, below.)
    if (alias.length && !job.cut && job.bridged.add(alias[0]).size > MAX_BRIDGES_PER_JOB) return failJob(dir, job, `the index disagrees with the file at more than ${MAX_BRIDGES_PER_JOB} places (last: ${step.damaged})`, true);
    // …and an ENCODED rendition is never bridged. Its keyframes follow what the decoder
    // calls one, which an HEVC film's open-GOP cue need not be, so bridging would cut
    // this rung where the copy does not, and a player that moves onto it at that seam
    // freezes for good. The copy plays such a film; its encoded rungs are declined (key
    // "…|enc": a 404 from now on, and the ladder drops the rung).
    // (not so on a grid: every rung is an encode of the same frames there)
    if (alias.length && job.enc && job.cut !== "g") return failJob(dir, job, `${step.damaged} — an encoded rendition cannot bridge it`, true);
    if (alias.length) console.warn(`[jit] ${path.basename(dir)}: ${step.damaged} — segment${alias.length > 1 ? "s" : ""} ${alias.join(", ")} share segment ${seg}'s bytes`);
    // Most such places the ordinary cut never meets: who is in the film plays on over them,
    // and the next playlist has that cut.
    if (alias.length && job.cut === "k" && job.key && !declinedReason(job.key)) decline(job.key, step.damaged);
    run.cursor = members[members.length - 1] + 1;
    run.nextSeg = (alias.length ? alias[alias.length - 1] : seg) + 1;
    // the segment an encoder was started for is decided: from here it yields
    // — once it is a little ahead of its reader (paceEncoder)
    if (job.enc) paceEncoder(job, run, Date.now());
    // a fast first segment is out (once it is on disk; as much film of a finer cut): the
    // rest at the ladder's own preset
    if (run.fast && !run.handed && run.warm == null && run.nextSeg - run.fromSeg >= (job.per || 1)) {
      run.handed = true;
      run.handAfter = seg;
    }
    // how much film this encoder has made since it started, and whether
    // somebody is waiting on it — encbudget notices one that falls behind
    if (job.enc) {
      const t = job.table[seg];
      budget.progress(run, t.start + (t.dur || 0) - job.table[run.fromSeg].start, job.waiting > 0);
    }
    run.queue = run.queue
      .then(async () => {
        await publish(dir, job, run, seg, members);
        for (const m of alias) {
          const to = segPath(dir, m, run.fmt);
          if (fs.existsSync(to)) continue;
          const part = `${to}.${run.gen}.part`;
          await fs.promises.copyFile(segPath(dir, seg, run.fmt), part);
          await moveInto(part, to);
        }
        if (alias.length) wake(job);
        await Promise.all(drop.map((i) => unlinkQuiet(gopPath(run, i))));
      })
      .catch((err) => {
        if (!run.stopped) failJob(dir, job, `could not publish segment ${seg}: ${err.message}`, false);
      });
    if (run.handAfter === seg) run.queue = run.queue.then(() => handOver(dir, job, run)).catch(() => {});
    // It has reached where another producer of this job started and is still going: from
    // here on the two would make the same segments. Its readers are the other one's now.
    // (What a producer decided before it is stopped is still published: the queue above
    // does not need the process.)
    if (run.nextSeg < job.table.length && job.producers.some((o) => o !== run && o.warm == null && firstOf(o) <= run.nextSeg && run.nextSeg <= o.nextSeg)) {
      console.log(`[jit] producer ${path.basename(dir)} from seg${run.fromSeg} met another at seg${run.nextSeg}`);
      stopRun(job, run);
      return wake(job);
    }
    // A warm-up (warmSegment) has made what it was started for, and nobody
    // came: it stops here. What it made stays for as long as the job does.
    if (run.warm != null && run.nextSeg > run.warm && !waitedOn(job, run)) {
      console.log(`[jit] warm-up ${path.basename(dir)} done at seg${run.nextSeg - 1}`);
      stopRun(job, run);
      return wake(job);
    }
    // Well ahead of its reader: the lowest CPU priority until the reader is near again,
    // so viewers still waiting for a first segment come first (lib/leadprio.js; the same
    // guard as parking, below)
    if (run.warm == null && !waitedOn(job, run) && (job.enc || job.readers.length)) {
      try { require("../lib/leadprio").step(run, run.proc && run.proc.pid, usage(job, run, Date.now()).lead / (job.per || 1)); } catch {}
    } else if (run.leadLow) {
      try { require("../lib/leadprio").step(run, run.proc && run.proc.pid, 0); } catch {}
    }
    // One far ahead of anything its reader asked for, or of where it began when nobody has
    // asked for a piece (an iPhone that left with the head of the film), stops here. (A warm-up
    // has its own bound, above.)
    if (run.warm == null && !waitedOn(job, run) && usage(job, run, Date.now()).lead >= leadMax(job)) {
      console.log(`[jit] parked ${path.basename(dir)} (${leadMax(job)} segments ahead of its reader)`);
      job.leadParked = true; // (resumeAhead starts one again in time)
      stopRun(job, run);
      return wake(job);
    }
  }
};

const gopOf = (run, i) => run.gops[i] || (run.gops[i] = { start: null, closed: false });

// ffmpeg opened GOP file i (so every earlier file is closed and complete).
const onOpened = (dir, job, run, i, start) => {
  if (run.stopped) return;
  const g = gopOf(run, i);
  if (start != null && g.start == null) g.start = start;
  // A run from the very top: file 0 is the top of the film by definition,
  // even when an audio packet happened to be written first.
  if (i === 0 && run.fromSeg === 0 && g.start == null) g.start = job.table[0].start;
  for (let j = i - 1; j >= 0 && run.gops[j] && !run.gops[j].closed; j--) run.gops[j].closed = true;
  if (i === 0 && run.fmt === "fmp4") {
    run.queue = run.queue.then(() => publishInit(dir, run)).then(() => wake(job)).catch((err) => {
      if (!run.stopped) failJob(dir, job, `could not publish init.mp4: ${err.message}`, false);
    });
  }
  advance(dir, job, run);
};

// ffmpeg finished GOP file i and listed it with its measured start.
const onClosed = (dir, job, run, i, start) => {
  if (run.stopped) return;
  if (!run.gops[i]) onOpened(dir, job, run, i, null); // the open line never came
  if (run.stopped) return;
  const g = gopOf(run, i);
  // The list's start is the splitting keyframe's pts for every file but the
  // first (whose entry starts at 0 whatever the stream does).
  if (i > 0 && Number.isFinite(start)) {
    if (g.start != null && Math.abs(g.start - start) > BOUNDARY_TOL_SEC) {
      // the log line and the list disagree: stop trusting the log line for
      // good, and nothing this run decided from it can be vouched for
      openLineTrusted = false;
      return failJob(dir, job, `ffmpeg's log and segment list disagree on GOP ${i} (${g.start} vs ${start})`, false);
    }
    g.start = start;
  }
  g.closed = true;
  advance(dir, job, run);
};

// An encoder steps down to below-normal priority (the server itself, and
// whoever else it is serving, come first from here on).
const yieldCpu = (run, proc = run.proc) => {
  if (run.yielding || !proc) return;
  run.yielding = true;
  // (held for somebody's start — lib/startfirst.js, the idle class on
  // Windows: that priority stays; letting go puts back the one this says)
  if (run.sfHeld) return;
  try { os.setPriority(proc.pid, viewerPriority()); } catch {}
};
// …but not while its reader is right behind it: what it makes next is what that
// viewer sees next, and an encode below normal priority makes a quarter of real time
// on a busy small machine. It keeps normal priority until it is YIELD_LEAD segments
// ahead of its reader, and, where a priority can be raised again (lib/prio.js), is
// raised back when its reader closes in.
const YIELD_LEAD = 2;
const paceEncoder = (job, run, now) => {
  if (!run || !run.proc || run.stopped) return;
  if (run.warm != null) return yieldCpu(run); // a warm-up yields from the start
  const lead = usage(job, run, now).lead;
  if (lead >= YIELD_LEAD * (job.per || 1)) return yieldCpu(run);
  if (run.yielding && !run.leadLow && !run.sfHeld && require("../lib/prio").canRaise()) {
    try { os.setPriority(run.proc.pid, os.constants.priority.PRIORITY_NORMAL); run.yielding = false; } catch {}
  }
};
const viewerPriority = () => {
  try { return require("../lib/prio").viewer(); } catch { return os.constants.priority.PRIORITY_BELOW_NORMAL; }
};

// Split a child's output stream into lines.
const eachLine = (stream, onLine) => {
  let buf = "";
  stream.setEncoding("utf8");
  stream.on("data", (d) => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      onLine(buf.slice(0, nl).replace(/\r$/, ""));
      buf = buf.slice(nl + 1);
    }
  });
  stream.on("end", () => { if (buf) onLine(buf); });
};

// Once a run's process is gone and its pending publishes are through, its
// scratch files go and the job forgets it.
const settle = (job, run) => {
  const q = run.queue;
  q.then(() => {
    if (run.queue !== q) return settle(job, run);
    job.runs.delete(run);
    return fs.promises.rm(run.pdir, { recursive: true, force: true });
  }).catch(() => {});
};

// Spawn a rolling producer emitting GOP files from just before table[fromSeg] to
// EOF, beside whatever producers the job already has (who is stopped for it is
// acquire's decision). `quiet`: nobody is waiting on it (a warm-up).
//
// THE FIRST SEGMENT FAST. A CPU encode a viewer is waiting on makes its first
// segment at x264 "ultrafast" and then hands over to an ordinary producer (handOver,
// from advance): ten softer seconds, a second or more sooner. (A warm-up too, which is
// over with them: whoever comes for them gets the ordinary producer after them.)
// It has to be THE SAME STREAM as the producer that takes over. Plain ultrafast is
// Constrained Baseline without B-frames, and the new sequence header mid-play is a
// 120–140 ms hitch in the decoder. With these arguments the header is superfast's
// byte for byte, and only what each picture says of itself differs.
// Not of a 4K source (enc.oneRun): there x264 is a tenth of the work, and what the
// second producer decodes again, from the keyframe before, is up to ten seconds of 4K
// while the viewer has six in hand.
const FAST_PRESET = "ultrafast";
const FAST_X264 = "8x8dct=1:bframes=3:b-adapt=0:b-pyramid=normal";
// In fMP4 that is not enough. The header stands ONCE, in the init segment, for every
// piece of the film (in MPEG-TS each piece carries its own), and it also holds the
// picture header: CAVLC or CABAC, weighted prediction. A piece made with other
// settings than the init segment's cannot be decoded at all. So there the whole
// header is the ladder's, byte for byte (ladder.js ONE_HEADER_X264).
const fastArgs = (args) => {
  const out = args.slice();
  const i = out.indexOf("-preset");
  // (already ultrafast — encbudget's preset while this machine is behind real
  // time: the ladder's own producers make that same stream, nothing to add)
  if (i < 0 || out[i + 1] == null || out[i + 1] === FAST_PRESET) return out;
  out[i + 1] = FAST_PRESET;
  out.splice(i + 2, 0, "-x264-params", out.includes("+global_header") ? require("./ladder").ONE_HEADER_X264 : FAST_X264);
  return out;
};
const handOver = (dir, job, run) => {
  if (run.stopped || job.broken || !run.input || run.nextSeg >= job.table.length) return;
  // (a successor from the next segment, unless another producer already covers it)
  if (job.producers.some((o) => o !== run && firstOf(o) <= run.nextSeg && run.nextSeg <= o.nextSeg + 1)) return;
  console.log(`[jit] fast start ${path.basename(dir)}: seg${run.fromSeg} out, the rest from seg${run.nextSeg} at the ladder's own preset`);
  const input = run.input;
  const from = run.nextSeg;
  stopRun(job, run);
  startProducer(dir, job, input, from);
  wake(job);
};
// A producer's scratch folder has a name of its own, for this run of the server and the next: one
// that a stopped producer, or a killed server, left behind is being deleted meanwhile.
let lastGen = Date.now();
const startProducer = (dir, job, input, fromSeg, { quiet = false, fast = false } = {}) => {
  checkKept(dir, job, input);
  if (!quiet) job.leadParked = false; // (a warm-up is not the film's own)
  // (a segment whose own keyframe is missing is made by a run from earlier)
  const asked = fromSeg;
  if (job.startFrom && job.startFrom.has(fromSeg)) fromSeg = job.startFrom.get(fromSeg);
  job.low = Math.min(job.low, fromSeg);
  job.gen++;
  const gen = ++lastGen;
  const run = {
    gen, fromSeg, asked, fmt: input.fmt, avc: job.avc, cut: job.cut, per: job.per, lastPlain: job.lastPlain, table: job.table,
    pdir: path.join(dir, `p${gen}`),
    gops: [], // per GOP file: { start (movie seconds) | null, closed }
    cursor: 0, // first GOP file not yet assigned to a segment
    nextSeg: fromSeg, // next segment to publish
    ended: false,
    stopped: false, // killed by us: nothing more is decided from its output
    startedAt: Date.now(),
    proc: null,
    queue: Promise.resolve(), // file work, strictly in order
    yielding: false, // an encoder: running below normal priority (see below)
    // the first segment fast (see FAST_PRESET): a CPU encode somebody waits on
    fast: !!(fast && input.enc && !input.enc.hw && !input.enc.oneRun && Array.isArray(input.enc.videoArgs) && input.enc.videoArgs.includes("-preset") && fromSeg < job.table.length - 1),
    input,
  };
  fs.mkdirSync(run.pdir, { recursive: true });
  const start = job.table[fromSeg].start;
  const args = producerArgs(run, run.fast ? { ...input, enc: { ...input.enc, videoArgs: fastArgs(input.enc.videoArgs) } } : input, fromSeg > 0 ? start : null);
  const proc = require("../lib/children").track(spawn(config.FFMPEG, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true }), "jit");
  // An encoder yields the CPU to the server itself, but not before it has made the
  // segment it was started for: a viewer is looking at a black screen for that one,
  // and on a busy machine a below-normal process may not run for a long time (9–52 s
  // for ten seconds of 480p that take one). So it starts at normal priority and steps
  // down (cpuwork.PRIORITY.viewer) once its first segment is out (advance).
  // It also says what it is (cpuwork.js): an encoder a viewer asked for is VIEWER work
  // from the start; a warm-up is SPECULATIVE, counted against nobody and stopped the
  // moment any viewer's encoder starts. A copy producer is neither.
  if (input.enc) {
    run.cost = input.enc.cost;
    run.memMb = input.enc.memMb;
    run.encoder = input.enc.encoder || null;
    run.encWhy = input.enc.why || null;
    if (input.enc.hw) { try { require("./hwenc").track(run, proc); } catch {} }
    if (quiet) {
      yieldCpu(run, proc);
      try {
        run.spec = require("./cpuwork").speculative.track(proc, {
          kind: "warm-up", label: path.basename(dir), cost: input.enc.cost, memMb: input.enc.memMb,
          onShed: (why) => {
            if (run.stopped || run.warm == null) return;
            console.log(`[jit] warm-up ${path.basename(dir)} stopped (${why || "a viewer needs the encoder"})`);
            stopRun(job, run);
            wake(job);
          },
        });
      } catch {}
    } else {
      asViewer(dir, job, run, proc);
    }
    // a CPU encoder may be held while somebody else waits for a first segment
    // — only with two segments made beyond its own viewers (aheadOf)
    if (!input.enc.hw) {
      try {
        startfirst().track(run, {
          child: proc, label: `${path.basename(dir)} from seg${fromSeg}`,
          aheadSec: () => aheadOf(job, run, Date.now()),
          priority: () => (run.leadLow ? os.constants.priority.PRIORITY_LOW : run.yielding ? viewerPriority() : os.constants.priority.PRIORITY_NORMAL),
          // (a speed measured across a hold says nothing: encbudget starts over)
          onRelease: () => budget.forget(run),
        });
      } catch {}
    }
  }
  let errTail = "";
  eachLine(proc.stderr, (line) => {
    const open = parseOpenLine(line);
    if (open) return onOpened(dir, job, run, open.idx, open.start);
    if (/error|invalid|failed|unable|no such/i.test(line)) errTail = (errTail + line + "\n").slice(-400);
  });
  eachLine(proc.stdout, (line) => {
    const done = parseListLine(line);
    if (done) onClosed(dir, job, run, done.idx, done.start);
  });
  proc.on("error", () => {});
  proc.on("close", (code) => {
    const i = job.producers.indexOf(run);
    if (i >= 0) job.producers.splice(i, 1);
    run.proc = null;
    budget.forget(run);
    if (code === 0 && require("./cutshort")(errTail)) code = 1; // (its drive dropped out: the film does not end here)
    if (code === 0 && !run.stopped) {
      // EOF: the last file is closed too, and no later keyframe will come
      run.ended = true;
      for (const g of run.gops) if (g) g.closed = true;
      advance(dir, job, run);
    } else if (code !== 0 && code !== null) {
      console.error(`[jit] producer exited ${code} (${path.basename(dir)} @seg${fromSeg}):`, errTail.trim());
      // (true: it is encoded another way from now on — the next request has the arguments for that)
      if (input.enc && input.enc.onExit) { try { if (input.enc.onExit(code, errTail)) job.encArgs = null; } catch {} }
      // The graphics card said no (no session, no memory): this hardware rendition stops
      // here, its viewers get "busy" at once, and the next request for it is made in
      // software (ladder.useHw). Nothing is declined: the file is fine.
      if (job.hw && !run.stopped) {
        let refused = false;
        try { refused = require("./hwenc")._internals.REFUSAL_RE.test(errTail); } catch {}
        if (refused) {
          job.refusedAt = Date.now();
          failJob(dir, job, "the graphics card refused the encode", false);
        }
      }
    }
    settle(job, run);
    wake(job);
  });
  run.proc = proc;
  job.producers.push(run);
  job.runs.add(run);
  console.log(`[jit] producer ${path.basename(dir)} from seg${fromSeg} (${start.toFixed(1)}s)${job.producers.length > 1 ? ` — ${job.producers.length} running` : ""}`);
  return run;
};

// Highest segment index already published in this dir (any producer), or -1.
const producedUpTo = (dir, fmt) => {
  const ext = fmt === "fmp4" ? ".m4s" : ".ts";
  let max = -1;
  try {
    for (const f of fs.readdirSync(dir)) {
      const m = f.endsWith(ext) && f.match(/^seg(\d{5})\./);
      if (m) max = Math.max(max, parseInt(m[1], 10));
    }
  } catch {}
  return max;
};

// Wait for the next publish (or a poll tick, whichever is first).
const tick = (job) =>
  new Promise((resolve) => {
    const woken = () => { clearTimeout(t); resolve(); };
    const t = setTimeout(() => { job.waiters.delete(woken); resolve(); }, WAIT_POLL_MS);
    job.waiters.add(woken);
  });

// Get a producer aimed at segment k, which none covers: "started", "refused" (an
// encoded rendition with no encoder to be had: recorded, the route says 503), or
// "busy" (every producer is somebody's: wait).
const acquire = (dir, job, input, k, now, polite = false) => {
  const essential = !!(job.enc && input.enc.essential);
  if (job.enc && input.enc) {
    if (input.enc.cost > 0) job.cost = input.enc.cost;
    if (input.enc.memMb > 0) job.memMb = input.enc.memMb;
  }
  const room = job.producers.length < MAX_PRODUCERS_PER_JOB
    && (job.enc ? encodeAdmission(job, essential).ok : extraCount() < MAX_EXTRA_PRODUCERS);
  const step = plan(job, now, { room, polite });
  if (step.wait) return "busy";
  // an encoder needs a slot (a copy never does)
  if (job.enc && !admitEncode(job, essential, step.steal || null, polite)) return "refused";
  if (step.steal) stopRun(job, step.steal);
  // (a viewer is waiting on this one — not a look-ahead: its first segment fast)
  startProducer(dir, job, input, k, { fast: !polite && !!job.enc });
  return "started";
};

// Serve segment k: instantly if published; else wait for the producer that is about
// to make it, or get one aimed at it (acquire) and wait.
// `gone`: () => true once the client that asked has closed the connection (a seek, a
// change of level, the player leaving). The wait ends then, or its producer would
// stay "somebody is waiting on this" for as long as the segment takes: not re-aimed,
// not parked, its encoder counted.
// `viewer`: who asks (the route has just said so: noteViewer).
const ensureSegment = async (dir, job, input, k, { gone = null, viewer = job.asker || null } = {}) => {
  const now = Date.now();
  job.lastAccess = now;
  if (!(k >= 0 && k < job.table.length)) return null;
  // One rendition, one set of encoder arguments for as long as its job lives: whatever
  // the first request decided (tone mapping depends on how busy the machine was) holds
  // for every later producer of this job.
  if (job.enc) {
    // (a rendition first asked for by a warm-up, or as a courtesy, and now by a viewer
    // for whom it is the only way to play, &need=1: admitted as that from here on)
    if (job.encArgs && input.enc && input.enc.essential && !job.encArgs.essential) job.encArgs = { ...job.encArgs, essential: true };
    input = { ...input, enc: job.encArgs || (job.encArgs = input.enc) };
  }
  checkKept(dir, job, input);
  job.fmt = input.fmt;
  const reader = noteReader(job, k, now, viewer);
  // a viewer is here: no warm-up bound applies, and what was speculative is theirs — unless
  // it is another spot than the one they are at (warmSegment, a second beside the first)
  const warm = job.producers.find((r) => r.warm != null);
  if (warm && coversRun(warm, k)) {
    promote(dir, job, warm);
    // they jumped there: what was made for the spot they left ends, as in plan()
    if (!contended(job, now)) for (const run of [...job.producers]) if (run !== warm && !waitedOn(job, run)) stopRun(job, run);
  } else if (warm && !covering(job, k) && !fs.existsSync(segPath(dir, k, input.fmt)) && ![...job.runs].some((run) => k >= firstOf(run) && k < run.nextSeg)) {
    stopRun(job, warm); // they jumped elsewhere (a film that plays on has its next piece made)
  }
  // A producer that was lowered to the idle priority for running far ahead
  // (lib/leadprio.js) is raised again HERE, by its reader's request. Not when it
  // publishes its next segment: at the idle priority on a busy machine it may publish
  // nothing for a long time, and that segment is what the reader is waiting for.
  for (const run of job.producers) {
    if (job.enc) paceEncoder(job, run, now);
    if (!run.leadLow) continue;
    try { require("../lib/leadprio").step(run, run.proc && run.proc.pid, usage(job, run, now).lead / (job.per || 1)); } catch {}
  }
  job.waiting = (job.waiting || 0) + 1;
  job.wanted.push(k);
  (job.wantedGone = job.wantedGone || []).push(gone);
  // A viewer waiting for its FIRST segment: encoders far enough ahead of their own
  // viewers stand still until it is out (lib/startfirst.js).
  const first = reader && !reader.got && !fs.existsSync(segPath(dir, k, input.fmt)) ? startfirst().wait(`${path.basename(dir)} seg${k}`) : null;
  try {
    const file = await ensureSegmentInner(dir, job, input, k, gone);
    if (file && reader && !reader.got) {
      // (its viewer cannot play this segment before it has it: the estimated playhead
      // starts moving now, not when it was asked for)
      const t = job.table[k];
      if (t && reader.anchorSec <= t.start + (t.dur || 0) + 1e-6) reader.anchorAt = Math.max(reader.anchorAt, Date.now());
      reader.got = true;
    }
    if (first) first.end();
    if (file && !(gone && gone())) resumeAhead(dir, job, input, k);
    return file;
  } finally {
    if (first) first.end();
    job.waiting--;
    let i = job.wanted.findIndex((x, j) => x === k && job.wantedGone[j] === gone);
    if (i < 0) i = job.wanted.indexOf(k);
    if (i >= 0) { job.wanted.splice(i, 1); job.wantedGone.splice(i, 1); }
  }
};
// An encoder was parked and its reader is getting close to the end of what it made:
// start one again at the first segment that is missing, before it is asked for, if
// that takes nothing from anybody (plan, polite).
const resumeAhead = (dir, job, input, k) => {
  if (job.broken) return;
  // a copy: only one this rule parked (a copy never parked runs on by itself,
  // and one a warm-up made is started when it is asked for, as always)
  if (!job.enc && !job.leadParked) return;
  const last = Math.min(k + leadMin(job), job.table.length - 1);
  // (what was found on disk is not looked for again at the next request, a segment further on)
  const seen = job.seen && k + 1 >= job.seen.from && k <= job.seen.to ? job.seen : (job.seen = { from: k + 1, to: k });
  for (let m = seen.to + 1; m <= last; m++) {
    if (fs.existsSync(segPath(dir, m, input.fmt))) { seen.to = m; continue; }
    if (covering(job, m)) return;
    for (const run of job.runs) if (m >= firstOf(run) && m < run.nextSeg) return; // on its way to disk
    acquire(dir, job, input, m, Date.now(), true);
    return;
  }
};
const ensureSegmentInner = async (dir, job, input, k, gone = null) => {
  const file = segPath(dir, k, input.fmt);
  if (fs.existsSync(file)) return file;
  let spawns = 0;
  let began; // where the last one began, if not at k
  let busySince = 0;
  const deadline = Date.now() + SEGMENT_WAIT_MS;
  while (Date.now() < deadline) {
    if (fs.existsSync(file)) return file;
    if (job.broken) return null;
    if (gone && gone()) return null; // nobody is waiting for this any more
    // not coming soon, or the producer died without delivering: aim here.
    if (!covering(job, k)) {
      // a publish already decided may still be on its way to disk
      const pending = [...job.runs].find((run) => k >= firstOf(run) && k < run.nextSeg);
      if (pending) {
        await pending.queue;
        if (fs.existsSync(file)) return file;
        if (job.broken) return null;
      }
      if (!covering(job, k)) {
        // A producer that keeps dying is not asked a fourth time.
        if (spawns >= MAX_SPAWNS_PER_WAIT) return null;
        const now = Date.now();
        const got = acquire(dir, job, input, k, now);
        if (got === "refused") return null;
        if (got === "started") {
          // (one begun earlier, before a damaged stretch, is not one that keeps dying)
          spawns = job.startFrom.get(k) === began ? spawns + 1 : 1;
          began = job.startFrom.get(k);
          busySince = 0;
        } else {
          // every producer is another reader's: its turn comes when one of
          // them is far enough ahead — or the honest answer is "busy"
          if (!busySince) busySince = now;
          if (now - busySince >= BUSY_WAIT_MS) {
            job.refusedAt = now;
            try { require("../lib/signals").hit("no-encoder", "rendition"); } catch {}
            return null;
          }
        }
      }
    }
    await tick(job);
    job.lastAccess = Date.now();
  }
  return null;
};

// ---------- before the viewer asks ----------
// WARM-UP. A client that knows a start is coming (the pointer is on Play, or the
// player is still loading its playlists) asks for the first segment with its own URL
// and &warm=1. A hint can never cost a viewer anything:
//  • a job with a producer gets one only when it copies a file that is here (half a second of
//    one core, beside the film's own: the line's pointer rests somewhere), one at a time — a
//    warm-up nobody came for ends — and it is nobody's reader. (Tried for an encode, Dec 2026:
//    the click came no sooner, two encoders stood in each other's way);
//  • it stops by itself WARM_AHEAD segments on, unless a real request arrives
//    first, which makes it an ordinary producer;
//  • an ENCODED rendition is warmed only where it fits beside the encoders that run
//    (the same sum as a viewer's own start), one such warm-up at a time, a few seconds of
//    film;
//  • WARM_MAX_PER_MIN starts a minute across the server, and as many rests on the line.
// Returns "ready" (already on disk), "coming" (a producer is about to make it),
// "started", or why not: "busy", "refused", "throttled", "no".
const WARM_AHEAD = 2;
const WARM_MAX_PER_MIN = 20; // (a copied piece: half a second of one core)
const warmStarts = [];
const warmRests = []; // (the pointer on the line: `line`)
const warmSegment = (dir, job, input, k, now = Date.now(), line = false) => {
  if (job.broken || !(k >= 0 && k < job.table.length)) return "no";
  job.lastAccess = now;
  // (what an earlier job kept is this one's only if it was made as this would make it. Nothing is thrown
  // away, and nothing vouched for, for a hint: the viewer's own request may have other arguments, tone
  // mapping for one goes by how busy the machine is)
  const ours = job.keptSig == null || job.keptSig === sigOf(job.enc ? { ...input, enc: job.encArgs || input.enc } : input, job.avc);
  if (job.enc && !job.encArgs && !ours) return "refused";
  if (ours && fs.existsSync(segPath(dir, k, input.fmt))) return "ready";
  if (covering(job, k)) return "coming";
  for (const run of job.runs) if (k >= firstOf(run) && k < run.nextSeg) return "coming"; // on its way to disk
  const film = job.producers.filter((r) => r.warm == null).length;
  if (film && (job.enc || /^https?:/.test(input.url) || film >= MAX_PRODUCERS_PER_JOB || extraCount() >= MAX_EXTRA_PRODUCERS + (job.producers.length > film ? 1 : 0))) return "busy";
  if (job.enc) {
    // Speculative work never takes room a viewer could want: only what the machine can
    // carry beside every encoder running now (encbudget), not while those are behind real
    // time, nor while somebody waits for a piece. Once running it is counted against nobody,
    // is the first thing stopped, and is a few seconds of film.
    if (budget.overloaded()) return "refused";
    // (an HDR film that would be left grey now, for want of CPU: not on a hint, the arguments
    // hold for the whole film)
    if (!job.encArgs && input.enc.grey) return "refused";
    const enc = job.encArgs || input.enc;
    let running = outsideEncodes();
    for (const j of jobs.values()) {
      if (!j.enc || j === job || !j.producers.length) continue;
      if (j.waiting > 0 || speculative(j)) return "refused";
      running += j.producers.length * costOfJob(j);
    }
    if (!budget.admit({ cost: enc.cost || budget.unit(), memMb: enc.memMb || 0, running, essential: !!enc.essential }).ok) return "refused";
    input = { ...input, enc: (job.encArgs = enc) };
    if (enc.cost > 0) job.cost = enc.cost;
    if (enc.memMb > 0) job.memMb = enc.memMb;
  }
  const made = line ? warmRests : warmStarts;
  while (made.length && now - made[0] > 60000) made.shift();
  if (made.length >= WARM_MAX_PER_MIN) return "throttled";
  made.push(now);
  for (const old of [...job.producers]) if (old.warm != null) stopRun(job, old); // (another spot's)
  const run = startProducer(dir, job, input, k, { quiet: true, fast: !!job.enc });
  // (a fast one is over with its first segment)
  run.warm = run.fast ? k + (job.per || 1) - 1 : k + WARM_AHEAD * (job.per || 1);
  return "started";
};

// A viewer LEFT a title (the player closed, or moved on): every producer of that
// title that nobody is waiting on is parked now, not at the idle reaper. What they
// made stays. Returns how many producers were stopped.
// WHOSE goodbye it is: it does nothing unless that viewer (`viewer`) read this
// title, and leaves alone every job another viewer asked something of within
// ABANDONED_MS (but for a producer beside theirs, which only the one who left was
// reading), so nobody can stop the encoder of a film they are not watching. No
// `viewer` at all (the server's own callers, the tests): every producer nobody waits
// on.
const VIEWER_TTL_MS = 10 * 60 * 1000;
const noteViewer = (job, viewer, now = Date.now()) => {
  if (!job || !viewer) return;
  job.asker = viewer;
  const seen = job.viewers || (job.viewers = new Map());
  seen.set(viewer, now);
  if (seen.size > 32) for (const [v, at] of seen) if (now - at > VIEWER_TTL_MS) seen.delete(v);
};
const release = (title, viewer, now = Date.now()) => {
  const owned = viewer !== undefined;
  if (owned) {
    let mine = false;
    for (const j of jobs.values()) {
      if (j.title === title && viewer && j.viewers && j.viewers.has(viewer) && now - j.viewers.get(viewer) <= VIEWER_TTL_MS) mine = true;
    }
    if (!mine) return 0;
  }
  let n = 0;
  for (const [d, j] of jobs) {
    if (j.title !== title) continue;
    if (owned && j.viewers) {
      j.viewers.delete(viewer);
      let others = false;
      for (const at of j.viewers.values()) if (now - at <= ABANDONED_MS) others = true;
      for (const r of j.readers) if (r.who && r.who.delete(viewer) && !r.who.size) r.left = true;
      if (others) { // somebody else is in this film
        for (const run of reapable(j, now)) {
          console.log(`[jit] producer ${path.basename(d)} from seg${run.fromSeg}: its viewer left — stopped`);
          stopRun(j, run);
          n++;
        }
        continue;
      }
    }
    if (!j.producers.length) continue;
    if (j.waiting > 0) { if (owned) againSoon(d, j); continue; }
    n += j.producers.length;
    park(d, j, "its viewer left");
  }
  return n;
};
// The goodbye travels beside the request that is dropped with it, and often arrives
// first: that request still counts as somebody waiting. So it is looked at once more
// a moment later, and stopped unless anybody has asked it for something since.
const BYE_AGAIN_MS = 800;
const againSoon = (d, j) => {
  const { asks } = j;
  setTimeout(() => {
    if (jobs.get(d) !== j || j.waiting > 0 || j.asks !== asks) return;
    park(d, j, "its viewer left");
  }, BYE_AGAIN_MS).unref();
};

// The segment of a table that holds second `sec` of the film (the one a
// player starting there asks for first). PURE.
const segmentAt = (table, sec) => {
  if (!table || !table.length) return -1;
  let lo = 0;
  let hi = table.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (table[mid].start <= sec) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};

// The fMP4 init segment (codec parameters, no media). Any producer writes
// it first thing, so if none is running, aim one at seg0. `gone`: as in ensureSegment.
const ensureInit = async (dir, job, input, { gone = null } = {}) => {
  job.lastAccess = Date.now();
  if (job.enc) input = { ...input, enc: job.encArgs || (job.encArgs = input.enc) };
  checkKept(dir, job, input);
  const file = path.join(dir, "init.mp4");
  let spawns = 0;
  const deadline = Date.now() + SEGMENT_WAIT_MS;
  while (Date.now() < deadline) {
    if (fs.existsSync(file)) return file;
    if (job.broken || (gone && gone())) return null;
    if (!job.producers.length) {
      if (spawns >= MAX_SPAWNS_PER_WAIT) return null;
      if (acquire(dir, job, input, 0, Date.now()) === "refused") return null;
      spawns++;
    }
    await tick(job);
    job.lastAccess = Date.now();
  }
  return null;
};

// Get-or-create the job for a stream's jit dir. `entry` is what tableFor returned.
// `enc`: this dir holds an ENCODED rendition (ladder.js): it counts against the
// encoder cap, and a boundary its encoder misses is held against the encodes of this
// file only (key "…|enc"), never against the copy, whose index was not the one that
// lied.
const jobFor = (dir, entry, { enc = false, hw = false } = {}) => {
  let job = jobs.get(dir);
  // A job that failed for a reason that is not the file's (a segment that could not be
  // renamed into place, ffmpeg's log and list disagreeing, the graphics card
  // refusing), with nothing left running: after BROKEN_RETRY_MS the next one to ask
  // starts it afresh.
  if (job && job.broken && !job.producers.length && !job.runs.size && !declinedReason(job.key) && Date.now() - (job.brokenAt || 0) >= (job.hw ? 0 : BROKEN_RETRY_MS)) {
    jobs.delete(dir);
    job = null;
  }
  let keptSig = null;
  if (!job) {
    // Whatever is in the dir was left by a job that is gone. Its PUBLISHED segments are
    // whole and were cut by the table rule its manifest names: kept when that is today's
    // rule, for checkKept to vouch for. Scratch, and anything without a manifest, is
    // never served.
    const made = readMade(dir);
    if (made) {
      keptSig = made.sig;
      try {
        const names = fs.readdirSync(dir);
        for (const f of names) {
          if (/^p\d+$/.test(f)) fs.promises.rm(path.join(dir, f), { recursive: true, force: true }).catch(() => {});
          else if (f.endsWith(".part")) unlinkQuiet(path.join(dir, f));
        }
        if (made.at < Date.now() - os.uptime() * 1000) dropUnsure(dir, names.filter((f) => !f.endsWith(".part")));
      } catch {}
      touchMade(dir);
    } else {
      removeDir(dir);
    }
    fs.mkdirSync(dir, { recursive: true });
    job = {
      producers: [], // live producers (runs), see "producers" above
      runs: new Set(), // every run whose publishes are not all on disk yet
      gen: 0, // producers started
      low: 0, // no segment before this one is on disk (trimBehind)
      lastAccess: Date.now(),
      table: entry.table, avc: !!entry.avc, key: blamed(entry, enc, hw),
      cut: entry.cut || null, per: entry.per || 1, lastPlain: entry.lastPlain, // (cutOf)
      hw: !!(enc && hw),
      broken: null, waiters: new Set(), waiting: 0,
      wanted: [], // the segments being waited on right now
      wantedGone: [], // …and, beside each, how to tell its client has hung up
      readers: [], lastReader: null, returns: [], ownReturns: [], twoAsOne: 0, contendedAt: 0,
      enc: !!enc, title: entry.key || dir, encArgs: null, refusedAt: 0,
      keptSig, made: null, // what the dir held from an earlier job, and how this one makes (checkKept)
      shortAt: new Map(), // segment -> runs that ended inside it (see advance)
      startFrom: new Map(), // segment -> the segment a run for it starts at (a damaged stretch)
      bridged: new Set(), // damaged stretches bridged, by their first segment (see nextSegment)
    };
    jobs.set(dir, job);
  }
  job.lastAccess = Date.now();
  job.asks = (job.asks || 0) + 1; // (see againSoon)
  return job;
};

// A DISK RUNNING SHORT. What is watched lies in its job's dir whole, and no sweep touches that: a
// few long films in one evening filled a small disk, and then everybody's film stopped. While
// less than MIN_FREE is left, the segments more than BEHIND behind the last of a job's readers
// go; for who jumps back there they are made again.
const BEHIND = 20; // ~2 minutes of film
const trimBehind = async () => {
  let n = 0;
  for (const [dir, job] of [...jobs]) {
    const upTo = () => Math.min(...job.readers.map((r) => r.seg)) - BEHIND * (job.per || 1);
    if (!job.readers.length) continue;
    while (job.low < upTo()) {
      const k = job.low++;
      for (const run of job.runs) run.gone = Math.max(firstOf(run), Math.min(job.low, run.nextSeg));
      await unlinkQuiet(segPath(dir, k, job.fmt));
      n++;
      job.seen = null;
    }
  }
  if (n) console.log(`[jit] the disk is short of space: up to ${n} segments behind their viewers removed`);
  return n;
};

// …and before any of that, what is kept of films nobody watches: up to the whole cache budget,
// which the sweep below looks at only every ten minutes.
const whenShort = async () => {
  const root = jitRoot();
  if ((await fs.promises.readdir(root, { withFileTypes: true })).some((e) => e.isDirectory() && !isLeftover(e.name) && !jobs.has(path.join(root, e.name)))) {
    const room = await freeBytes(); // (what goes is deleted a moment later)
    if (room + (await sweepDisk()).freed >= MIN_FREE) return;
  }
  await trimBehind();
};

// Idle reaper, and the producers a job has no reader for (see reapable).
setInterval(() => {
  const now = Date.now();
  // (sweepTimer: only in the process that has the port. There what is kept of films nobody watches
  // goes with no film playing too: below 2 GB none starts)
  if ((jobs.size || sweepTimer) && require("../lib/disk").freeBytesCached(config.CACHE_DIR) < MIN_FREE) whenShort().catch(() => {});
  for (const [dir, job] of jobs) {
    if (now - job.lastAccess > IDLE_MS) {
      stopProducers(job);
      jobs.delete(dir);
      // what it made, or found and nobody asked for, stays (a broken job's never does),
      // bounded by sweepDisk
      const keep = !job.broken && (!!job.made || job.keptSig != null);
      if (keep) {
        touchMade(dir);
        for (const run of job.runs) fs.promises.rm(run.pdir, { recursive: true, force: true }).catch(() => {});
      } else {
        removeDir(dir);
      }
      console.log(`[jit] idle-killed ${path.basename(dir)}${keep ? " (its segments are kept)" : ""}`);
      continue;
    }
    for (const run of reapable(job, now)) {
      console.log(`[jit] producer ${path.basename(dir)} from seg${run.fromSeg} has no reader — stopped`);
      stopRun(job, run);
    }
  }
}, 30000).unref?.();

// ---------- the jit cache on disk, bounded ----------
// Every dir under <cache>/jit that no job in memory holds is either KEPT (a manifest
// of today's rule, used within KEEP_MS or KEEP_ENC_MS) or garbage. Garbage goes; kept dirs go
// oldest first while the cache is over its byte budget (config "jitCacheGB", default
// 20) or the disk is short of MIN_FREE. A dir a job holds is never touched. Async
// throughout, and each removal is a rename first, re-checked against the jobs at
// that moment.
const KEEP_MS = 6 * 3600 * 1000;
// What the CPU has encoded (a copy is made again in a second): until the evening after,
// when the film left half-way is gone on with. The byte budget is the same.
const KEEP_ENC_MS = 36 * 3600 * 1000;
const keepMsOf = (dir) => (/-h264(-|$)/.test(path.basename(dir)) ? KEEP_ENC_MS : KEEP_MS);
const MIN_FREE = 5 * 1024 * 1024 * 1024;
const jitRoot = () => path.join(config.CACHE_DIR, "jit");
const budgetBytes = () => (config.JIT_CACHE_GB > 0 ? config.JIT_CACHE_GB : 20) * 1024 * 1024 * 1024;
const freeBytes = async () => {
  try { const sfs = await fs.promises.statfs(jitRoot()); return sfs.bavail * sfs.bsize; } catch { return Infinity; }
};
let sweeping = null;
const sweepDisk = ({ now = Date.now(), budget = budgetBytes(), minFree = MIN_FREE, free = freeBytes } = {}) => {
  if (sweeping) return sweeping;
  sweeping = (async () => {
    const root = jitRoot();
    let list = [];
    try { list = await fs.promises.readdir(root, { withFileTypes: true }); } catch { return { removed: 0, freed: 0, total: 0, kept: 0 }; }
    const rows = [];
    let total = 0;
    let removed = 0;
    let freed = 0;
    const room = await free(); // (before anything goes: what is dropped is deleted later, by rmqueue)
    const drop = async (abs, size) => {
      if (jobs.has(abs)) return false; // taken again since we looked
      removeDir(abs);
      removed++;
      freed += size;
      total -= size;
      return true;
    };
    const dirs = [];
    for (const e of list) {
      if (!e.isDirectory()) continue;
      const abs = path.join(root, e.name);
      if (isLeftover(e.name)) removeDir(abs); // a removal a previous run did not finish
      else dirs.push(abs);
    }
    const sizes = await require("../lib/foldersize").sizes(dirs);
    if (!sizes) return { removed: 0, freed: 0, total: 0, kept: 0 }; // (the drive does not answer)
    for (const [i, abs] of dirs.entries()) {
      const size = sizes[i];
      total += size;
      if (jobs.has(abs)) continue;
      let made = null;
      let last = 0;
      try {
        made = JSON.parse(await fs.promises.readFile(path.join(abs, MADE), "utf8"));
        last = (await fs.promises.stat(path.join(abs, MADE))).mtimeMs;
      } catch {}
      if (!made || made.algo !== ALGO || now - last > keepMsOf(abs)) { await drop(abs, size); continue; }
      rows.push({ abs, size, last });
    }
    rows.sort((a, b) => a.last - b.last);
    for (const r of rows) {
      if (total <= budget && room + freed >= minFree) break;
      await drop(r.abs, r.size);
    }
    if (removed) console.log(`[jit] cache: ${removed} dir(s) removed, ${Math.round(freed / 1048576)} MB freed, ${Math.round(Math.max(0, total) / 1048576)} MB kept`);
    return { removed, freed, total: Math.max(0, total), kept: rows.length };
  })().finally(() => { sweeping = null; });
  return sweeping;
};
// Called once this process owns the port (server.js), never at module load: a second
// instance that is about to fail to bind must not touch the live one's cache.
let sweepTimer = null;
const bootSweep = () => {
  if (sweepTimer) return;
  const first = setTimeout(() => { sweepDisk().catch(() => {}); }, 30 * 1000);
  first.unref?.();
  sweepTimer = setInterval(() => { sweepDisk().catch(() => {}); }, 10 * 60 * 1000);
  sweepTimer.unref?.();
};

// Under memory pressure the watchdog asks: drop the segment tables (they are
// re-read from the file in a few ms) and kill every idle producer now.
try {
  require("../lib/watchdog").onSoftHeal(() => {
    // the tables nobody is using go (they are re-read in a few ms); those of jobs asked
    // something of in the last two minutes stay, or every viewer's next segment re-reads
    // the file's index at once
    const now0 = Date.now();
    const used = new Set();
    for (const j of jobs.values()) if (now0 - (j.lastAccess || 0) <= 120000) used.add(j.title);
    let n = 0;
    for (const k of [...tables.keys()]) if (!used.has(k)) { tables.delete(k); n++; }
    let killed = 0;
    const now = Date.now();
    for (const job of jobs.values()) {
      // a producer someone is waiting on, or that served a segment in the
      // last two minutes (a paused viewer, a full buffer), is not idle
      if (now - job.lastAccess > 120000 && job.producers.length && !(job.waiting > 0)) {
        killed += job.producers.length;
        stopProducers(job);
      }
    }
    return `jit: ${n} tables dropped, ${killed} idle producers stopped`;
  });
} catch {}

const liveCount = () => { let n = 0; for (const j of jobs.values()) n += j.producers.length; return n; };
// Every ffmpeg this module has running: what it is for, since when, and how long ago
// anybody last asked its job for anything (the healer's "stuck helper" check).
const helpers = (now = Date.now()) => {
  const out = [];
  for (const [dir, j] of jobs) for (const r of j.producers) out.push({ kind: "jit", name: path.basename(dir), startedAt: r.startedAt || 0, idleMs: now - (j.lastAccess || now), enc: !!j.enc });
  return out;
};

// Stop a job and forget it (tests; the reaper does the same on idle).
const dropJob = (dir) => {
  const job = jobs.get(dir);
  if (!job) return;
  stopProducers(job);
  jobs.delete(dir);
};

module.exports = {
  bootSweep,
  sweepDisk,
  budgetBytes,
  liveCount,
  helpers,
  declinedList,
  forgetDeclined,
  tableFor,
  playlistText,
  playlistStart,
  cutOf,
  easyStart,
  sameCut,
  cutFor,
  cutFromQuery,
  cutDeclined: (key, cut) => !!cut && !!declinedReason(cutKey(key, cut)),
  // It will not be made, now or later (the route: 404, "ask for the list again"). Not so of the
  // graphics card's: the next request has the CPU's.
  refused: (job) => !!job.broken && !job.hw && !!declinedReason(job.key),
  slowPiece: (table, k, waitMs) => waitMs >= Math.min(SLOW_PIECE_MS, 1000 * (((table && table[k]) || {}).dur || Infinity)),
  jobFor,
  ensureSegment,
  ensureInit,
  warmSegment,
  segmentAt,
  release,
  noteViewer,
  segPath,
  declinedReason,
  // the media clock's constant offset (an AirPlay subtitle playlist maps its cues onto it)
  TS_OFFSET_SEC,
  // the quality ladder (ladder.js, the routes)
  encodeCount,
  encodesBeside,
  encodeRoom,
  encodeRoomSoon,
  encodeLoad,
  // (a grid does not follow the file's keyframes: what an encode met there says nothing about it)
  encodeDeclined: (key, cut = null) => (cut === "g" ? null : declinedReason(encKey(key)) || (cut ? declinedReason(encKey(cutKey(key, cut))) : null)),
  hwDeclined: (key) => declinedReason(hwKey(key)),
  // What is known of a rendition's job (ladder.useHw): null when there is none.
  jobState: (dir) => {
    const j = jobs.get(dir);
    return j ? { producers: j.producers.length, lastAccess: j.lastAccess || 0, broken: j.broken || null, hw: !!j.hw } : null;
  },
  refusedJustNow: (job) => Date.now() - (job.refusedAt || 0) < 2000,
  // Test-only.
  _internals: {
    buildTable, producedUpTo, nextSegment, parseOpenLine, parseListLine, producerArgs,
    dropJob, decline,
    setDeclinedFile: (f) => { declinedFile = f; declined = null; },
    TARGET_SEG_SEC, TS_OFFSET_SEC, BOUNDARY_TOL_SEC, FINE_SEC, gridTable, gridKeys,
    COPY_AUDIO_KBPS, sourceRate, admitEncode, park, tables, building, MAX_TABLES, get MAX_ENCODES() { return budget.slots(); }, ENC_LEAD_MAX, ENC_LEAD_MIN, COPY_LEAD_MAX, COPY_LEAD_MIN,
    // producers and readers
    plan, noteReader, usage, aheadOf, trimBehind, BEHIND, reapable, contended, coversRun, extraCount, stopRun,
    MAX_PRODUCERS_PER_JOB, MAX_EXTRA_PRODUCERS, CLAIM_MS, READER_TTL_MS, STEAL_LEAD, BUSY_WAIT_MS, COVER_AHEAD,
    setOutsideEncodes: (fn) => { outsideEncodes = fn; },
    sigOf, checkKept, readMade, MADE, KEEP_MS, jitRoot,
    jobs, encodeCensus, abandoned, ABANDONED_MS, speculative, promote, WARM_AHEAD, WARM_MAX_PER_MIN, warmStarts, warmRests, advance, yieldCpu, paceEncoder, YIELD_LEAD, fastArgs, FAST_PRESET, FAST_X264,
  },
};
