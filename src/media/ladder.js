// The quality ladder: one HLS MASTER playlist over the jit full-timeline
// stream (jit.js), so the player itself moves between renditions — up and
// down, at a segment boundary, with no rebuild.
//
// Every rendition is cut by the SAME segment table (the file's own keyframe
// index): the top one is the file's video as it is (a copy) or, for a device
// that cannot decode that codec, a full H.264 encode; below it come 720p and
// 480p encodes — only heights BELOW the top one, never an upscale. An encoded
// rendition is made by the same producer as the copy, with the encoder forced
// to put a keyframe on every keyframe of the source (`-force_key_frames
// source`) and to keep every frame's own timestamp (`-fps_mode passthrough`,
// `-enc_time_base -1`). So jit's rule — one file per GOP, grouped by measured
// start time, every declared boundary checked — holds for it unchanged, and
// segment k of any rendition holds the same frames of the film.
// Measured 2026-10-08 on Knives Out (HEVC) and Night Hunter (H.264, 60 fps):
// GOP starts and frame counts identical between the copy and a 480p encode.
//
// Nothing here runs unless a client asks for the master playlist. A rendition
// nobody plays is never produced; one that is left is stopped (jit parks an
// encoder that has run far ahead of its reader) and reaped when idle.
//
// This module is the arithmetic and the text: which rungs, what each one
// costs on the wire, the playlist, the encoder's arguments. The producing,
// the grouping and the checking are jit.js.
const os = require("os");
const config = require("../config");
const tonemap = require("./tonemap");

// The capped renditions: the SAME heights and ceilings the single-rendition
// capped streams use (remux.js CAPS — "h264-720" / "h264-480"), in kbit/s.
const CAPS = {
  "h264-720": { h: 720, maxrate: 2200, bufsize: 4400, audio: 128 },
  "h264-480": { h: 480, maxrate: 1000, bufsize: 2000, audio: 96 },
};
// The full encode ("h264": the top rung where the device cannot decode the
// file). crf 18 like the single-rendition encode, but under a ceiling chosen
// by its height — without one its bitrate is whatever the film needs, and a
// BANDWIDTH could not be stated honestly.
const TOP_AUDIO = 192;
// the copy's sound (jit.js COPY_AUDIO_KBPS: stereo AAC, the copy's only re-encode)
// — when the route names no sound plan (the torrent side). A library stream
// carries one (media/sound.js: the film's own channels for a device that takes
// them, 192k per pair, never under 192k), and every figure below counts ITS rate.
const COPY_AUDIO = 192;
const topCeiling = (outH) => (outH > 720 ? 10000 : outH > 480 ? 5000 : 2500);

// A segment is at least this long (jit's table rule; only the last one may be
// shorter), which bounds how far a rate-controlled stream can exceed its
// ceiling over one segment: maxrate + bufsize / duration.
const SEG_MIN_SEC = 6;
// What is served weighs more than the streams' nominal rates. Measured on
// produced segments of three films, 2026-10-08:
//  • a copy: 1% over the bytes the file holds for the same stretch (which
//    already include the file's own audio and subtitles) — 8% is allowed;
//  • an encode: the container (MPEG-TS packet and PES headers, PAT/PMT at
//    every GOP) plus how far superfast's single-pass rate control runs over
//    its ceiling. Means over 30 consecutive segments came to 1214–1255 kbit/s
//    for the 480p rung (ceiling 1000 + 96 audio: +11…15%) and 2468–2510 for
//    720p (2200 + 128: +6…8%). 16% covers every one of them.
const MUX_OVERHEAD = 1.08;
const ENC_OVERHEAD = 1.16;

// libx264 threads for a ladder encode: half the machine. Two may run at once
// (jit's cap), and the server still has to serve everyone else.
// (the CPUs this process may use — lib/cpucount.js: an affinity mask, a
// cpuset, a cgroup quota; os.cpus() lists the whole machine)
const ENC_THREADS = Math.max(2, Math.floor(require("../lib/cpucount").count() / 2));

const even = (n) => Math.max(2, Math.round(n / 2) * 2);

// The picture size a rendition comes out at (what its scale filter produces).
const dimsFor = (name, width, height) => {
  if (!(width > 0 && height > 0)) return null;
  if (name === "copy") return { w: width, h: height };
  const cap = CAPS[name];
  if (cap) {
    const h = Math.min(cap.h, height);
    return { w: even((width * h) / height), h: h === height ? even(height) : h };
  }
  // "h264": anything wider than 1920 is folded down, nothing is upscaled
  const w = Math.min(1920, width);
  return { w: w === width ? even(width) : w, h: even((height * w) / width) };
};
// The scale filter itself — the same expressions remux.js uses.
const scaleFor = (name) => (CAPS[name] ? `scale=-2:min(${CAPS[name].h}\\,ih)` : "scale=min(1920\\,iw):-2");

// Rate figures of an encoded rendition, kbit/s. `sound` (sound.plan): the
// film's own channels (more than two) are carried at that plan's rate, 192k
// per pair, on every rung. STEREO keeps each rung's own rate (the full
// encode 192k, the lighter rungs 128k / 96k): measured in streaming round 3,
// the lighter rungs at 192k made far seeks onto them slower on 5 Mbit/s
// (the 480p segment 8 % heavier: 9.7 s of seek stops over two plays on
// master, 11.0 s at 192k, 9.0 s at the old rates) — rule zero kept them
// (docs/qa/streaming-round-3/web.md, "for elia").
const rateFor = (name, outH, sound = null) => {
  const cap = CAPS[name];
  const audio = (own) => (sound && sound.ch > 2 && sound.kbps > 0 ? sound.kbps : own);
  if (cap) return { maxrate: cap.maxrate, bufsize: cap.bufsize, audio: audio(cap.audio) };
  const max = topCeiling(outH);
  return { maxrate: max, bufsize: max * 2, audio: audio(TOP_AUDIO) };
};

// Which renditions a title gets, top first. `top`: "copy" (the device decodes
// the file's codec) or "h264". `maxHeight` (a data-saver client): nothing
// taller than that — and if that leaves nothing, the smallest there is.
const rungNames = ({ width, height, top = "copy", maxHeight = 0 }) => {
  const first = top === "h264" ? "h264" : "copy";
  const topDims = dimsFor(first, width, height);
  if (!topDims) return [first]; // size unknown: no honest lower rung can be named
  const names = [first, ...Object.keys(CAPS).filter((n) => CAPS[n].h < topDims.h)];
  if (!(maxHeight > 0)) return names;
  const fits = names.filter((n) => dimsFor(n, width, height).h <= maxHeight);
  return fits.length ? fits : [names[names.length - 1]];
};

// ---------- CODECS ----------
// H.264 levels: [level_idc, MaxMBPS, MaxFS, MaxBR (kbit/s, High profile), MaxDpbMbs]
const H264_LEVELS = [
  [30, 40500, 1620, 12500, 8100],
  [31, 108000, 3600, 17500, 18000],
  [32, 216000, 5120, 25000, 20480],
  [40, 245760, 8192, 25000, 32768],
  [41, 245760, 8192, 62500, 32768],
  [42, 522240, 8704, 62500, 34816],
  [50, 589824, 22080, 168750, 110400],
  [51, 983040, 36864, 300000, 184320],
  [52, 2073600, 36864, 300000, 184320],
];
const DPB_FRAMES = 4; // superfast: 1 reference + the B-frame reorder depth
// The lowest level that holds this picture at this rate. The encoder is TOLD
// this level, so the playlist's CODECS is what the stream says of itself.
const h264Level = (w, h, fps, maxrateK) => {
  const mbs = Math.ceil(w / 16) * Math.ceil(h / 16);
  const rate = fps > 0 ? fps : 30;
  for (const [idc, mbps, fs, br, dpb] of H264_LEVELS) {
    if (mbs <= fs && mbs * rate <= mbps && maxrateK <= br && mbs * DPB_FRAMES <= dpb) return idc;
  }
  return 52;
};
const hex2 = (n) => n.toString(16).padStart(2, "0");
const AAC = "mp4a.40.2";
const encCodecs = (levelIdc) => `avc1.6400${hex2(levelIdc)},${AAC}`;

// The file's own video, as an RFC 6381 string — or null when it cannot be
// said for certain (the attribute is then left out rather than guessed).
const H264_PROFILES = { "constrained baseline": "42e0", baseline: "4200", main: "4d00", extended: "5800", high: "6400", "high 10": "6e00", "high 4:2:2": "7a00", "high 4:4:4 predictive": "f400" };
const HEVC_PROFILES = { main: "1.6", "main 10": "2.4" };
const copyCodecs = (f) => {
  if (!f || !(f.level > 0)) return null;
  const profile = String(f.profile || "").toLowerCase();
  if (f.codec === "h264" && H264_PROFILES[profile]) return `avc1.${H264_PROFILES[profile]}${hex2(f.level)},${AAC}`;
  if (f.codec === "hevc" && HEVC_PROFILES[profile]) return `hvc1.${HEVC_PROFILES[profile]}.L${f.level}.B0,${AAC}`;
  return null;
};

// ---------- BANDWIDTH ----------
// An encoded rendition: its rate control's own bound. Over a window of T
// seconds a VBV-constrained stream carries at most maxrate*T + bufsize bits,
// so the worst segment (T >= 6s) peaks at maxrate + bufsize/6; plus the
// audio, plus the container. AVERAGE is the ceiling itself.
const encBandwidth = (r) => ({
  peak: Math.ceil((r.maxrate + r.bufsize / SEG_MIN_SEC + r.audio) * 1000 * ENC_OVERHEAD),
  avg: Math.ceil((r.maxrate + r.audio) * 1000 * ENC_OVERHEAD),
});
// The copy: read off the file. `rate` is what jit measured from the keyframe
// index — the bytes the file holds between two segment boundaries, over the
// time between them: the busiest segment (peak) and the whole film (avg).
// Those bytes are the video plus everything else in the file (its own audio
// tracks, subtitles), so they overstate the video a little; the audio we send
// (192k AAC — jit.js COPY_AUDIO_KBPS) and the container are added on top. An upper bound, as the
// attribute is defined. null when the index gave no figure.
// `otherBps`: what the file's OTHER streams carry (its own audio tracks,
// bit/s, as ffprobe states them — research-stream-efficiency, 2026-11-28).
// The copy replaces them with our one AAC track, so they are taken off: a
// film with a 640k E-AC-3 track declared 640k more than the copy sends, and
// a player on a line just above the film's average left the film's own
// picture for an encode it did not need. Never more than half the measured
// rate (a stated bit rate can be wrong; the declaration stays an upper bound
// in every sane case). 0 / unknown: as before.
// `audioKbps`: the sound the copy sends (sound.plan's rate; 192 without one).
const copyBandwidth = (rate, otherBps = 0, audioKbps = COPY_AUDIO) => {
  if (!(rate && rate.peak > 0 && rate.avg > 0)) return null;
  const off = otherBps > 0 ? Math.min(otherBps, rate.avg / 2) : 0;
  const a = (audioKbps > 0 ? audioKbps : COPY_AUDIO) * 1000;
  return {
    peak: Math.ceil((rate.peak - off + a) * MUX_OVERHEAD),
    avg: Math.ceil((rate.avg - off + a) * MUX_OVERHEAD),
  };
};

// ---------- the rungs, described ----------
// facts: what probe() returned (or null). rate: jit's entry.rate (or null).
// Returns [{ name, w, h, bandwidth, average, codecs, fps, level }] — a rung
// whose numbers cannot be stated honestly is not offered: without the picture
// size there are no encoded rungs, without a rate for the copy there is no
// ladder at all (an ABR player would be choosing blind).
const describe = ({ facts, rate, top = "copy", maxHeight = 0, lower = true, anyRate = false, sound = null }) => {
  const width = facts ? facts.width : 0;
  const height = facts ? facts.height : 0;
  const fps = facts && facts.fps > 0 ? facts.fps : 0;
  const out = [];
  const first = top === "h264" ? "h264" : "copy";
  for (const name of rungNames({ width, height, top, maxHeight })) {
    const d = dimsFor(name, width, height);
    if (name === "copy") {
      const bw = anyRate ? { peak: 0, avg: 0 } : copyBandwidth(rate, facts && facts.otherBps, sound ? sound.kbps : COPY_AUDIO);
      if (!bw) return [];
      out.push({ name, w: d ? d.w : 0, h: d ? d.h : 0, bandwidth: bw.peak, average: bw.avg, codecs: copyCodecs(facts), vcodec: (facts && facts.codec) || null, fps, level: null });
      continue;
    }
    // the top encode is the title itself for its device: no size, no ladder.
    // The rungs under the top are offered only while `lower` says so.
    if (!d) { if (name === first) return []; continue; }
    if (name !== first && !lower) continue;
    const r = rateFor(name, d.h, sound);
    const level = h264Level(d.w, d.h, fps, r.maxrate);
    const bw = encBandwidth(r);
    out.push({ name, w: d.w, h: d.h, bandwidth: bw.peak, average: bw.avg, codecs: encCodecs(level), vcodec: "h264", fps, level });
  }
  // A smaller picture that costs MORE than the file itself is not a rung (a
  // lean source: its own peak is under the encode's ceiling). The ladder
  // must go down in BANDWIDTH as it goes down in size.
  if (!anyRate && out.length && out[0].name === "copy") {
    return out.filter((r) => r.name === "copy" || r.bandwidth < out[0].bandwidth);
  }
  return out;
};

// The master playlist. `query(name)` gives the variant's query string (the
// routes own the parameter names). fMP4 needs version 7 like its media
// playlists.
const masterText = (rungs, query, fmt) => {
  const lines = ["#EXTM3U", `#EXT-X-VERSION:${fmt === "fmp4" ? 7 : 3}`, "#EXT-X-INDEPENDENT-SEGMENTS"];
  for (const r of rungs) {
    const attrs = [`BANDWIDTH=${r.bandwidth}`, `AVERAGE-BANDWIDTH=${r.average}`];
    if (r.w > 0 && r.h > 0) attrs.push(`RESOLUTION=${r.w}x${r.h}`);
    if (r.fps > 0) attrs.push(`FRAME-RATE=${r.fps.toFixed(3)}`);
    if (r.codecs) attrs.push(`CODECS="${r.codecs}"`);
    lines.push(`#EXT-X-STREAM-INF:${attrs.join(",")}`);
    lines.push(`index.m3u8${query(r.name)}`);
  }
  return lines.join("\n") + "\n";
};

// ---------- the encoder's arguments ----------
// For jit's producer, in place of "-c:v copy". `vf`: the whole filter chain
// when the source is HDR and gets tone-mapped (tonemap.js), else null and the
// rendition's own scale is used.
const encVideoArgs = (rung, { vf = null, fmt = null } = {}) => {
  const r = rateFor(rung.name, rung.h);
  return [
    "-c:v", "libx264",
    // the same picture the single-rendition encode makes (remux.js)
    "-preset", require("./encbudget").presetNow() /* superfast; ultrafast while this machine is behind real time */,
    "-crf", "18",
    "-pix_fmt", "yuv420p",
    "-profile:v", "high",
    "-level:v", (rung.level / 10).toFixed(1),
    "-threads", String(ENC_THREADS),
    // A keyframe exactly where the SOURCE has one — nowhere is a boundary
    // decided here; jit groups and checks the result against the table. The
    // -g is only a backstop for a source with no keyframe for 600 frames.
    "-g", "600",
    "-force_key_frames", "source",
    "-forced-idr", "1",
    // Every frame keeps its own timestamp, in the source's time base: no
    // frame is dropped or duplicated to fit a rate, no time is rounded to a
    // frame grid (measured: without these the boundaries drift by up to
    // 0.4 ms and a gap in the source is filled with duplicates).
    "-fps_mode", "passthrough",
    "-enc_time_base", "-1",
    "-vf", vf || scaleFor(rung.name),
    "-maxrate", `${r.maxrate}k`,
    "-bufsize", `${r.bufsize}k`,
    ...(fmt === "fmp4"
      ? [
          // fMP4: the init segment is written before the first frame is
          // encoded, so the parameter sets must be in the encoder's header,
          // not in-band.
          "-flags:v", "+global_header",
          // …and every packet's duration is made the REAL step to the next
          // one. The MP4 muxer starts each fragment where the previous one's
          // last duration says it ended. The encoder's nominal frame
          // duration (16.667 ms, rounded to 17) is not always the real step
          // (16 or 17 ms — the source's millisecond timestamps): when it is
          // longer the muxer "repairs" the next keyframe by throwing its PTS
          // away, and when shorter it moves that PTS by the difference —
          // measured: a segment's first keyframe shown two frames early.
          // With exact durations there is nothing to repair. (The copy has
          // the mild form only: its durations are rounded DOWN, so a
          // boundary lands at most 1 ms early.)
          "-bsf:v", "setts=pts=PTS:dts=DTS:duration=if(eq(NEXT_DTS\\,NOPTS)\\,DURATION\\,NEXT_DTS-DTS)",
        ]
      : []),
  ];
};

// ---------- what a source is ----------
// One ffprobe of the first video stream: size, frame rate, profile and level
// (for CODECS), and the colour facts tone mapping decides from. Cached — a
// file's video does not change (the key carries its mtime).
// (asked through tonemap.probeJson — the one colour probe of the server)
const parseFacts = (json) => {
  let j;
  try { j = typeof json === "string" ? JSON.parse(json) : json; } catch { return null; }
  const f = tonemap.parseProbe(j);
  if (!f) return null;
  const s = ((j && j.streams) || []).find((x) => !x.codec_type || x.codec_type === "video") || {};
  f.profile = s.profile || null;
  f.level = Number.isFinite(s.level) && s.level > 0 ? s.level : null;
  return f;
};
const facts = new Map(); // key -> facts
const failed = new Map(); // key -> failedAt
const inflight = new Map();
const FAIL_TTL = 60 * 1000;
// …and kept on disk (data/cache/ladder-facts.json): the probe is the one
// ffprobe the master playlist waits on, and the memory above starts empty at
// every restart — measured on a 2-CPU instance beside a title page's picture
// work: 5.1 s for one episode's probe (its timeout is 5 s: a little busier and
// it fails, and a file that needs an encode then gets no ladder for a minute).
// A file's video does not change while its key (its date) does not.
const FACTS_KEEP = 3000;
let factStore = null;
const disk = () => {
  if (factStore === false) return null;
  if (!factStore) {
    try {
      const { JsonStore } = require("../lib/jsonstore");
      factStore = new JsonStore(require("path").join(config.CACHE_DIR, "ladder-facts.json"), { v: 1, facts: {} });
      if (!factStore.data.facts || typeof factStore.data.facts !== "object") factStore.data.facts = {};
    } catch { factStore = false; return null; }
  }
  return factStore;
};
const fromDisk = (key) => {
  const st = disk();
  const hit = st && st.data.facts[key];
  return hit && hit.f ? hit.f : null;
};
const toDisk = (key, f) => {
  const st = disk();
  if (!st) return;
  st.data.facts[key] = { f, at: Date.now() };
  const keys = Object.keys(st.data.facts);
  if (keys.length > FACTS_KEEP) {
    keys.sort((a, b) => (st.data.facts[a].at || 0) - (st.data.facts[b].at || 0));
    for (const k of keys.slice(0, keys.length - FACTS_KEEP)) delete st.data.facts[k];
  }
  st.save();
};
const probe = (key, input, { http = false } = {}) => {
  if (facts.has(key)) return Promise.resolve(facts.get(key));
  {
    const kept = fromDisk(key);
    if (kept) {
      if (facts.size > 500) facts.clear();
      facts.set(key, kept);
      return Promise.resolve(kept);
    }
  }
  if (!config.FFPROBE || Date.now() - (failed.get(key) || 0) < FAIL_TTL) return Promise.resolve(null);
  let p = inflight.get(key);
  if (p) return p;
  // (the server's one colour probe — tonemap.probeJson: the tone mapping asks
  // the same question about the same source, and is answered by this one)
  p = tonemap.probeJson(input, { http }).then((j) => (j ? parseFacts(j) : null)).then((f) => {
    inflight.delete(key);
    if (f) {
      if (facts.size > 500) facts.clear();
      facts.set(key, f);
      try { toDisk(key, f); } catch {}
    } else {
      if (failed.size > 500) failed.clear();
      failed.set(key, Date.now());
    }
    return f;
  });
  inflight.set(key, p);
  return p;
};

// What the file's audio streams carry, bit/s (copyBandwidth): one ffprobe of
// every audio stream's stated bit rate, the sum of those it states. Kept with
// the video's facts (and on disk with them). 0 when nothing is stated or the
// probe fails — the copy's rate is then declared as before.
const otherStreamsBps = (input) =>
  new Promise((resolve) => {
    if (!config.FFPROBE) return resolve(0);
    require("child_process").execFile(
      config.FFPROBE,
      ["-v", "error", "-select_streams", "a", "-show_entries", "stream=bit_rate", "-of", "csv=p=0", input],
      { windowsHide: true, timeout: 5000, maxBuffer: 256 * 1024 },
      (err, out) => {
        if (err) return resolve(0);
        let sum = 0;
        for (const line of String(out || "").split("\n")) {
          const n = Number(line.trim());
          if (Number.isFinite(n) && n > 0 && n < 10e6) sum += n;
        }
        resolve(Math.round(sum));
      },
    );
  });
// The facts with otherBps filled in (once per file: a later call finds it set).
const withOthers = async (key, input, f, http) => {
  if (!f || http || f.otherBps !== undefined) return f;
  f.otherBps = await otherStreamsBps(input);
  try { toDisk(key, f); } catch {}
  return f;
};

// The whole of an encoded rendition's side of a producer input: { name,
// essential, videoArgs, audioRate, onExit }. Async only for an HDR source
// (the tone-map support check runs once per process). `busy`: another encode
// is already running — tone mapping then demands twice the headroom.
// What a rendition costs the machine (encbudget.js): the source's size,
// codec and frame rate, the rung's height, tone mapping or not.
const specFor = (name, f, tonemapped = false) => ({
  srcW: f && f.width, srcH: f && f.height, codec: f && f.codec, fps: f && f.fps,
  outH: CAPS[name] ? CAPS[name].h : 0, tonemap: !!tonemapped,
});
const costFor = (name, f, tonemapped = false) => require("./encbudget").costFor(specFor(name, f, tonemapped));

// `need`: this rung is the only way its viewer can play the file even
// though it is not the full one — the master playlist offered it BECAUSE the
// full encode did not fit (see master). It is then admitted like the top rung.
// Decoder threads for a software encode. Measured 2026-10-18 on this PC (16
// threads), 30 s of each source → the full 1080p rung, ffmpeg -benchmark:
//   4K HEVC 10-bit: default 914 MB, 9.1–10.6 s · 6 threads 602 MB, 9.9 s ·
//                   4 threads 539 MB, 14.2 s (too few for 4K)
//   1080p HEVC:     default 480 MB, 6.2 s · 4 threads 383 MB, 6.3 s
//   1080p H.264:    default 369 MB, 7.8 s · 4 threads 299 MB, 7.5 s
// CPU seconds the same in every case.
const decodeThreads = (f) => (f && f.width * f.height > 1920 * 1088 ? 6 : 4);

// `hw`: encode this rendition on the graphics card (media/hwenc.js — the
// route decided, see useHw): the same contract, NVENC arguments instead of
// libx264's, a cost of a sliver of CPU (sound and packaging; the picture is
// the card's work), and the card's refusal noted when it says no.
const HW_COST = 0.15;
const HW_MEM_MB = 400;
const encFor = async (rung, f, { fmt = null, busy = false, label = "", need = false, hw = false, sound = null } = {}) => {
  const hwArgs = hw ? (() => {
    const d = dimsFor(rung.name, f.width, f.height);
    return d ? require("./hwenc").argsFor(f, { dims: d, rate: rateFor(rung.name, d.h), level: rung.level, fmt }) : null;
  })() : null;
  if (hwArgs) {
    const hwenc = require("./hwenc");
    const a = hwArgs;
    return {
      name: rung.name,
      hw: true,
      cost: HW_COST,
      memMb: HW_MEM_MB,
      essential: rung.name === "h264" || !!need,
      inputArgs: a.inputArgs,
      videoArgs: a.videoArgs,
      audioRate: `${rateFor(rung.name, rung.h, sound).audio}k`,
      encoder: `${hwenc.LABEL[a.family] || a.family}${a.onCard ? "" : " (decoded by the CPU)"}`,
      onExit: (code, stderr) => { hwenc.noteExit(code, stderr); },
    };
  }
  let vf = null;
  if (f && tonemap.enabled() && tonemap.isHdr(f)) {
    await tonemap.probeSupport();
    vf = tonemap.vfFor(f, { scale: scaleFor(rung.name), outHeight: CAPS[rung.name] ? CAPS[rung.name].h : 0, busy, label });
  }
  return {
    name: rung.name,
    // the decoder's threads (input side): ffmpeg's default is one per CPU,
    // each holding its own frames — on 16 threads a 4K HEVC decode held
    // 0.9 GB. 4 (6 above 1080p) decode just as fast here and hold 20–40%
    // less (measured: decodeThreads)
    inputArgs: ["-threads", String(decodeThreads(f))],
    encoder: vf ? "x264 on the CPU, tone-mapped" : "x264 on the CPU",
    cost: costFor(rung.name, f, !!vf),
    memMb: require("./encbudget").memOf(specFor(rung.name, f, !!vf)),
    // the top rung of a device that cannot play the file any other way; the
    // rungs below a copy are a courtesy to a slow line (jit's cap treats
    // them differently)
    essential: rung.name === "h264" || !!need,
    videoArgs: encVideoArgs(rung, { vf, fmt }),
    audioRate: `${rateFor(rung.name, rung.h, sound).audio}k`,
    // a tone-mapped producer that died in its filters: plain encode from now on
    onExit: vf ? (code, stderr) => { if (code) tonemap.veto(f, stderr); } : null,
  };
};

// The master playlist for one source, from a request's query — the part the
// library and the torrent routes share.
//   ?top=copy|h264   the top rung: the file's video as it is (default), or the
//                    full encode for a device that cannot decode its codec
//   ?max=<height>    nothing taller than this (a data-saver client)
//   ?seg=fmp4        fragmented-MP4 segments in every rendition (Apple)
//   ?vtag=hvc1       the hvc1 sample tag on a copied HEVC rendition (Apple)
//   ?a=<n>           the file's n-th audio track, in every rendition
//   (`sound`, from the route: the sound every rendition carries — sound.plan;
//   its rate is in every BANDWIDTH, and &snd=mc rides every variant when it
//   is the film's own channels)
// Resolves { text } or { status, message }: 503 = no encoder is free for a
// ladder that needs one (try the single-rendition URL), 404 = no honest
// ladder can be stated for this source.
//
// When the device needs the full encode (?top=h264) and it does not fit the
// machine's budget right now, the answer degrades in this order:
//   1. a LOWER rung that fits (720p, then 480p) is offered instead, marked
//      &need=1 so it is admitted as the viewer's only way to play;
//   2. failing that, a short wait (an encoder about to be parked frees its
//      room within seconds);
//   3. failing that, the quick 503.
const master = async (entry, { key, input, http = false, query = {}, jit, sound = null }) => {
  const fmt = query.seg === "fmp4" ? "fmp4" : null;
  const audio = audioFromQuery(query.a);
  const top = query.top === "h264" ? "h264" : "copy";
  const maxHeight = Math.max(0, parseInt(query.max, 10) || 0);
  const f = await withOthers(key, input, await probe(key, input, { http }), http);
  const encodable = !!config.FFMPEG && !jit.encodeDeclined(key);
  const hdr = !!(f && tonemap.enabled() && tonemap.isHdr(f)); // (the dearer case, for the asking)
  // (on the graphics card an encode costs the CPU a sliver — media/hwenc.js;
  // a new rendition goes there when it is switched on and has a session free)
  const onCard = (() => { try { const hwenc = require("./hwenc"); return hwenc.mode() === "auto" && hwSource(f) && hwenc.canUse(f) && !(jit.hwDeclined && jit.hwDeclined(key)); } catch { return false; } })();
  const fits = (name, essential) => jit.encodeRoom(key, essential, onCard ? HW_COST : costFor(name, f, hdr));
  let need = null; // a lower rung offered because the full encode does not fit
  if (top === "h264") {
    if (!encodable) return { status: 404, message: "This file cannot be re-encoded on the full timeline" };
    if (!fits("h264", true)) {
      const srcH = f && f.height > 0 ? f.height : 1080;
      need = Object.keys(CAPS).find((n) => CAPS[n].h < srcH && fits(n, true)) || null;
      if (!need) {
        const soon = jit.encodeRoomSoon ? await jit.encodeRoomSoon(key, true, costFor("h264", f, hdr)) : false;
        if (!soon) return { status: 503, message: "Server is busy transcoding other streams" };
      }
    }
  }
  const lower = encodable && (need ? true : fits("h264-720", false));
  let rungs = describe({ facts: f, rate: entry.rate, top, maxHeight: need ? Math.min(maxHeight || Infinity, CAPS[need].h) : maxHeight, lower, sound });
  // degraded: only what fits is offered, the first of it as the viewer's own
  if (need) rungs = rungs.filter((r) => r.name !== "h264" && fits(r.name, true));
  if (!rungs.length) {
    return maxHeight > 0 && encodable && !lower
      ? { status: 503, message: "Server is busy — the lighter streams aren't available right now" }
      : { status: 404, message: "No quality ladder for this file" };
  }
  const q = (name) =>
    `?v=${name}${fmt ? "&seg=fmp4" : ""}${name === "copy" && query.vtag === "hvc1" ? "&vtag=hvc1" : ""}${audio ? `&a=${audio}` : ""}${sound && sound.tag ? "&snd=mc" : ""}${need && name !== "copy" ? "&need=1" : ""}`;
  return { text: masterText(rungs, q, fmt), rungs, degraded: need || null };
};

// The producer input of one ENCODED rendition (for a segment or init
// request): `base` is the copy's input ({ url, extra }), the rest is added.
// Resolves null when the rendition cannot be described (the probe failed) —
// the caller answers 404.
const encInput = async (base, { key, name, top, fmt, audio, http = false, jit, label = "", need = false, hw = false, why = "", sound = null }) => {
  const f = await probe(key, base.url, { http });
  const rung = describe({ facts: f, top: name === "h264" ? "h264" : top || "copy", lower: true, anyRate: true }).find((r) => r.name === name);
  if (!rung) return null;
  const enc = await encFor(rung, f, { fmt, busy: jit.encodeCount() > 0, label, need, hw: hw && hwSource(f), sound });
  enc.why = enc.hw ? why : why || "on the CPU, as always";
  return { ...base, fmt, audio, vtagHvc1: false, enc, ...(sound ? { sound } : {}) };
};

// ---------- where a player will start ----------
// The rung a player begins on, given what its line carried the last time it
// played a film: the highest that fits in 80% of it, the lowest when none
// does, the top when nothing is known. THE SAME RULE the website applies
// (public/js/playstart.js startRung — test/ladder.test.js holds the two to
// each other): the server uses it only to start making the right first
// segment before the player has asked (routes/stream.js, the start hint).
// `rungs` top first, as describe() returns them. Returns an index, or -1.
const START_HEADROOM = 0.8;
// (by the rung's AVERAGE when it has one — the player's own start judges a
// known line so (public/js/screens/player.js ladderApply, ladderAvgOn: the
// ~100 s buffer takes the peaks). Judged by the BANDWIDTH here, the warm-up
// went to another rung than the one the player began on — streaming round 3:
// a 720p encode warmed for nothing while the copy's first segment waited.)
// Only on a ladder of ONE codec: on a two-codec one (an HEVC copy over H.264
// rungs) the rig measured the warm-up on the copy leading hls.js up onto the
// 720p encode on 5 Mbit/s, which could not keep up (four far seeks a play:
// 21.6 s stopped against master's 13.4) — there the start is judged by the
// BANDWIDTH, as before. (`codecs`: the RFC 6381 strings; unknown = one codec.)
const oneCodec = (rungs) => new Set(rungs.map((r) => r.vcodec || String(r.codecs || "").slice(0, 4)).filter(Boolean).map((c) => (c === "avc1" ? "h264" : c === "hvc1" || c === "hev1" ? "hevc" : c))).size <= 1;
const startRung = (rungs, kbps) => {
  if (!rungs || !rungs.length) return -1;
  if (!(kbps > 0)) return 0;
  const byAvg = oneCodec(rungs);
  const rate = (r) => (byAvg && r.average > 0 ? r.average : r.bandwidth);
  const fits = rungs.findIndex((r) => rate(r) > 0 && rate(r) <= kbps * 1000 * START_HEADROOM);
  return fits >= 0 ? fits : rungs.length - 1;
};
// A client's start hint — the X-Aurora-Start header on a playlist request:
// "at=<seconds>[; kbps=<what the line carried>][; v=<rendition it will begin on>]".
// null when there is none or it makes no sense. PURE.
const parseStartHint = (header) => {
  if (header == null) return null;
  const out = { at: null, kbps: 0, v: null };
  for (const part of String(header).slice(0, 120).split(";")) {
    const [k, v] = part.split("=").map((s) => (s || "").trim());
    if (k === "at" && /^\d+(\.\d+)?$/.test(v)) out.at = parseFloat(v);
    else if (k === "kbps" && /^\d+$/.test(v)) out.kbps = parseInt(v, 10);
    else if (k === "v" && (v === "copy" || v === "h264" || CAPS[v])) out.v = v;
  }
  return out.at != null && out.at >= 0 && out.at < 1e6 ? out : null;
};

// ---------- on the graphics card, or not ----------
// A source the card path may take: its size is known and it is not HDR
// (tone mapping is a CPU filter here — those stay in software).
const hwSource = (f) => !!(f && f.width > 0 && f.height > 0 && !(tonemap.enabled() && tonemap.isHdr(f)));
// Which job dir an ENCODED rendition is made in: the software one (as
// always) or its hardware twin ("-hw", media/hwenc.js). Sticky: whichever of
// the two already has a job (somebody is watching it, or was moments ago)
// keeps it, so a viewer never has the encoder changed under them. Only a
// rendition nobody is making goes to the card — when hardware encoding is
// on (hwenc.decide: the boot check passed, the family's picture is proven,
// a session is free), the source is not HDR, and the card has not failed on
// this file. Resolves { hw, why } — `why` is shown on the admin page beside
// the running encode. (The copy never asks.)
const useHw = async ({ key, dir, input, http = false, jit }) => {
  const hwenc = require("./hwenc");
  if (hwenc.mode() === "off") return { hw: false, why: "hardware encoding is switched off" };
  const live = (d) => jit.jobState ? jit.jobState(d) : null;
  const sw = live(dir);
  const hw = live(`${dir}-hw`);
  if (hw && !hw.broken && (!sw || hw.lastAccess >= sw.lastAccess)) return { hw: true, why: "this rendition is being made on the graphics card (kept there for its viewers)" };
  if (sw && !sw.broken) return { hw: false, why: "this rendition is being made on the CPU (kept there for its viewers)" };
  if (jit.hwDeclined && jit.hwDeclined(key)) return { hw: false, why: "the graphics card's encode of this file failed before" };
  const f = await probe(key, input, { http });
  if (f && tonemap.enabled() && tonemap.isHdr(f)) return { hw: false, why: "HDR: tone mapping is a CPU filter" };
  const d = hwenc.decide(f);
  return { hw: !!(d.ok && hwSource(f)), why: d.why };
};

// The jit cache dir of one rendition of one source. The copy with the first
// audio track keeps the names it always had (`key`, `key-f4`). `soundTag`
// (sound.plan's tag): "" for stereo, "-s6" for the film's own 5.1.
const dirName = (key, name, fmt, audio, soundTag = "") =>
  key + (name && name !== "copy" ? `-${name}` : "") + (fmt === "fmp4" ? "-f4" : "") + (audio > 0 ? `-a${audio}` : "") + (/^-s[3-6]$/.test(soundTag || "") ? soundTag : "");

// What ?v= may name on a jit URL. Anything else is the copy, as before.
const renditionFromQuery = (v) => (v === "h264" || CAPS[v] ? v : "copy");
const audioFromQuery = (a) => Math.max(0, Math.min(31, parseInt(a, 10) || 0));

module.exports = {
  master,
  encInput,
  describe,
  masterText,
  probe,
  encFor,
  costFor,
  useHw,
  hwSource,
  HW_COST,
  dirName,
  renditionFromQuery,
  audioFromQuery,
  startRung,
  parseStartHint,
  _internals: {
    START_HEADROOM,
    CAPS, dimsFor, scaleFor, rateFor, rungNames, h264Level, encCodecs, copyCodecs,
    encBandwidth, copyBandwidth, otherStreamsBps, withOthers, encVideoArgs, parseFacts, topCeiling, specFor,
    seedFacts: (key, f) => facts.set(key, f), // (tests: a source whose probe is already known)
    forgetMemory: () => { facts.clear(); failed.clear(); }, // (tests: a restart — the disk is kept)
    factsOnDisk: () => { const st = disk(); return st ? st.data.facts : null; },
    SEG_MIN_SEC, MUX_OVERHEAD, ENC_OVERHEAD, ENC_THREADS, decodeThreads,
  },
};
