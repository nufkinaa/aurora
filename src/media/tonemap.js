// Tone mapping for HDR sources that have to be RE-ENCODED to 8-bit H.264: folding 10
// bits to 8 with `-pix_fmt yuv420p` alone gives a grey, washed-out picture. This
// module decides WHEN an encode gets a tone-map filter and builds the one -vf chain
// for it. All three must hold:
//  1. The source REALLY is HDR, known from ffprobe on the file itself, never
//     from a release name. Dolby Vision without an HDR10/HLG base layer (profile
//     5) gets a chain of its own (dv5.js), under the same three rules.
//  2. This ffmpeg can do it: zscale (libzimg) + tonemap, checked by running the
//     chain once (probeSupport).
//  3. It stays comfortably above real time on THIS host (predictSpeed(),
//     MIN_SPEED, doubled when another encode is already running): a live stream
//     that falls behind is worse than a grey one.
//
// Measured on an i7-10700K (fps before -> after tone mapping); the model constants
// below are fitted to it and scaled by the host's own filter speed:
//     2160p -> 1080p    84 -> 50      1080p -> 1080p   145 ->  73
//     2160p ->  720p   103 -> 73      1080p ->  720p   262 -> 131
//     2160p ->  480p   107 -> 93      1080p ->  480p   321 -> 208
// The filter costs ~4.2 ms per OUTPUT megapixel, so the downscale always comes first.
// Kill switch: AURORA_TONEMAP=0 (off / false / no).
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const config = require("../config");
const dv5 = require("./dv5");

const MIN_SPEED = 1.5;
// Fitted to the table above, in milliseconds per frame at REF_MPPS: decode +
// downscale per SOURCE megapixel, x264 superfast per OUTPUT megapixel, a constant.
// The fit runs 0–8% pessimistic against every measured row.
const REF_MPPS = 235;
const MS_PER_SRC_MP = 0.95;
const MS_PER_OUT_MP = 2.2;
const MS_CONST = 0.5;
const ASSUMED_FPS = 30; // when the probe could not read a frame rate

const enabled = () => !/^(0|off|false|no)$/i.test(String(process.env.AURORA_TONEMAP || "").trim());

const lower = (s) => String(s == null ? "" : s).trim().toLowerCase();

// "pq" | "hlg" | "dv5" | null. `v` is what parseProbe returns (transfer + optional dv).
// Dolby Vision's bl_signal_compatibility_id says what the base layer is: 1 = HDR10,
// 4 = HLG, 6 = HDR10 (Blu-ray, profile 7), 2 = SDR, 0 = none (profile 5 and AV1
// 10.0: IPT-PQ-C2, which zscale would read as BT.2020 PQ and turn green/purple).
// Only a known mappable base is touched. Profile 5 is IPT-PQ-C2 by definition, so its
// colour tags are not asked: most files leave them out. (10.0 stays untouched: its
// curves sit in AV1's own metadata, which nothing here reads.)
const hdrKind = (v) => {
  if (!v) return null;
  if (v.dv && v.dv.profile === 5 && !v.dv.compat) return "dv5";
  const t = lower(v.transfer);
  const kind = t === "smpte2084" ? "pq" : t === "arib-std-b67" ? "hlg" : null;
  if (!kind) return null;
  const dv = v.dv;
  if (dv) {
    const profile = Number.isFinite(dv.profile) ? dv.profile : null;
    const compat = Number.isFinite(dv.compat) ? dv.compat : null;
    if (profile === null || profile === 5) return null;
    if (compat !== null) {
      if (compat !== 1 && compat !== 4 && compat !== 6) return null;
    } else if (profile !== 7 && profile !== 8) {
      return null;
    }
  }
  return kind;
};
const isHdr = (v) => hdrKind(v) !== null;

// What zscale is TOLD the input is. Left to itself it reads the colour tags off each
// decoded frame, and a file whose container says PQ while its bitstream says nothing
// fails with "no path between colorspaces": a dead stream instead of a grey one.
// Anything not recognised is not guessed at: no filter.
const PRIMARIES = { "": "bt2020", unknown: "bt2020", unspecified: "bt2020", bt2020: "bt2020", bt709: "bt709", smpte432: "smpte432", smpte431: "smpte431" };
const MATRICES = { "": "bt2020nc", unknown: "bt2020nc", unspecified: "bt2020nc", bt2020nc: "bt2020nc", bt2020c: "bt2020c", bt709: "bt709" };

// The size a job's own scale filter will produce: a capped rendition folds to
// its height, the full one folds anything wider than 1920 (never upscaling).
const outDims = (width, height, outHeight) => {
  const w = width > 0 ? width : 3840; // unknown = assume the expensive case
  const h = height > 0 ? height : 2160;
  if (outHeight > 0) {
    const oh = Math.min(outHeight, h);
    return { srcW: w, srcH: h, outW: Math.round((w * oh) / h), outH: oh };
  }
  const ow = Math.min(1920, w);
  return { srcW: w, srcH: h, outW: ow, outH: Math.round((h * ow) / w) };
};

// Predicted speed of the whole tone-mapped encode, as a multiple of real time.
// `mpps` = megapixels/second through the tone-map chain on this host (probeSupport);
// the rest of the pipeline is assumed to scale with the same number. `chain`: how fast
// the job's own chain is beside that one (profile 5's, probeDv5).
const predictSpeed = ({ width, height, outHeight, fps, mpps, chain = 1 }) => {
  if (!(mpps > 0)) return 0;
  const d = outDims(width, height, outHeight);
  const srcMP = (d.srcW * d.srcH) / 1e6;
  const outMP = (d.outW * d.outH) / 1e6;
  const base = (MS_PER_SRC_MP * srcMP + MS_PER_OUT_MP * outMP + MS_CONST) * (REF_MPPS / mpps);
  const ms = base + (outMP * 1000) / (mpps * chain);
  const rate = fps > 0 ? fps : ASSUMED_FPS;
  return 1000 / ms / rate;
};

// The chain itself. zscale to linear light AND BT.709 primaries in one step
// (byte-identical to the textbook two-step form, ~12% faster), float RGB for the
// tonemap filter, hable with no desaturation, back to BT.709 limited-range 8-bit
// 4:2:0, tagged bt709 all the way out.
const tonemapChain = (kind, pin, min, full) =>
  [
    `zscale=tin=${kind === "hlg" ? "arib-std-b67" : "smpte2084"}:pin=${pin}:min=${min}${full ? ":rin=pc" : ""}:t=linear:npl=100:p=bt709`,
    "format=gbrpf32le",
    "tonemap=tonemap=hable:desat=0",
    "zscale=t=bt709:m=bt709:r=tv",
    "format=yuv420p",
  ].join(",");

const defaultScale = (outHeight) => (outHeight > 0 ? `scale=-2:min(${outHeight}\\,ih)` : "scale=min(1920\\,iw):-2");

// The decision, with its reason (for the log and the tests). Pure.
//   transfer/primaries/matrix/range/pixFmt/width/height/fps/dv: the source
//   outHeight   the capped rendition's height, or 0/undefined for the full one
//   scale       the job's own scale filter; it goes FIRST (default: the same
//               expressions remux.js uses)
//   available   { ok, mpps } from probeSupport()
//   busy        another encode is already running: demand twice the headroom
//   force       not a live encode: no speed gate
//   dv5         a profile 5 film's tables (dv5Ready)
//   from        the film's second at which the job's own clock reads 0 (a job with -ss);
//               none = the job keeps the file's clock (-copyts)
const decide = (o = {}) => {
  if (!enabled()) return { vf: null, why: "off" };
  const kind = hdrKind(o);
  if (!kind) return { vf: null, why: o.dv && (lower(o.transfer) === "smpte2084" || lower(o.transfer) === "arib-std-b67") ? "dolby-vision-base" : "sdr" };
  const a = o.available;
  if (!a || !a.ok) return { vf: null, why: "unsupported", kind };
  const isDv5 = kind === "dv5";
  if (isDv5 && !(a.dv5 && a.dv5.ok)) return { vf: null, why: "unsupported", kind };
  if (isDv5 && !o.dv5) return { vf: null, why: "dolby-vision-base", kind }; // its RPU says other colours than profile 5's
  const pin = PRIMARIES[lower(o.primaries)];
  const min = MATRICES[lower(o.matrix)];
  if (!isDv5 && (!pin || !min)) return { vf: null, why: "unknown-colours", kind };
  let speed = null;
  if (!o.force) {
    speed = predictSpeed({ width: o.width, height: o.height, outHeight: o.outHeight, fps: o.fps, mpps: a.mpps, chain: isDv5 ? a.dv5.speed : 1 });
    const need = MIN_SPEED * (o.busy ? 2 : 1);
    if (!(speed >= need)) return { vf: null, why: "too-slow", kind, speed, need };
  }
  const scale = o.scale || defaultScale(o.outHeight);
  if (isDv5) return { vf: dv5.chain({ scale, ...o.dv5, shift: o.from == null ? 0 : o.from + (o.start || 0) }), why: "ok", kind, speed };
  return { vf: `${scale},${tonemapChain(kind, pin, min, lower(o.range) === "pc")}`, why: "ok", kind, speed };
};
const filterFor = (o) => decide(o).vf;

// ---- what this ffmpeg can do, and how fast (once per process) ----

const CAL_W = 1280;
const CAL_H = 720;
const CAL_SHORT = 24;
const CAL_LONG = 216;
const GRAY = `color=c=gray:s=${CAL_W}x${CAL_H}:r=24,format=yuv420p10le`;
const runChain = (kind, frames, { src = GRAY, vf = tonemapChain(kind, "bt2020", "bt2020nc", false) } = {}) =>
  new Promise((resolve) => {
    const t0 = process.hrtime.bigint();
    execFile(
      config.FFMPEG,
      [
        "-v", "error", "-f", "lavfi", "-i", src,
        "-frames:v", String(frames),
        "-vf", vf,
        "-f", "null", "-",
      ],
      { windowsHide: true, timeout: 30000 },
      (err) => resolve(err ? null : Number(process.hrtime.bigint() - t0) / 1e6),
    );
  });

// ---- …remembered between starts ----
// The answer belongs to the pair (this ffmpeg, this CPU), and timing it costs 12
// CPU-seconds on a two-core box right when its viewers are reconnecting. So it is
// kept in cache/tonemap-speed.json: the fastest timing ever taken, and after
// SETTLED_AFTER timings nothing is run any more.
// "chain failed" is never remembered (a busy minute can cause it), nor is an ffmpeg
// that did not answer the filter list; "filters missing" read off a list that DID
// come back is.
const SETTLED_AFTER = 6;
const io = {
  runChain,
  filters: () =>
    new Promise((resolve) => {
      execFile(config.FFMPEG, ["-hide_banner", "-filters"], { windowsHide: true, timeout: 8000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => resolve(err ? null : String(out || "")));
    }),
  key: () => {
    try {
      const st = fs.statSync(config.FFMPEG);
      const cpus = os.cpus();
      return `${config.FFMPEG}|${st.size}|${Math.floor(st.mtimeMs)}|${cpus.length}|${cpus[0] ? cpus[0].model : ""}`;
    } catch {
      return null;
    }
  },
  file: () => path.join(config.CACHE_DIR, "tonemap-speed.json"),
  read: (file) => fs.promises.readFile(file, "utf8"),
  write: (file, text) => fs.promises.writeFile(file, text),
};
let timings = 0; // how many timings the kept mpps is the fastest of
const remembered = async () => {
  try {
    const key = io.key();
    if (!key) return null;
    const j = JSON.parse(await io.read(io.file()));
    if (!j || j.v !== 1 || j.key !== key || typeof j.ok !== "boolean") return null;
    if (j.ok && !(Number.isFinite(j.mpps) && j.mpps > 0)) return null;
    if (!(j.dv5 && j.dv5.ok === true && j.dv5.speed > 0)) delete j.dv5;
    return j;
  } catch {
    return null;
  }
};
const remember = (s) => {
  try {
    const key = io.key();
    if (!key) return;
    if (!s.ok && (s.why !== "filters missing" || s.unsure)) return;
    const text = JSON.stringify({ v: 1, key, ok: s.ok, zscale: s.zscale, tonemap: s.tonemap, mpps: s.mpps, ...(s.ok ? {} : { why: s.why }), ...(s.dv5 && s.dv5.ok ? { dv5: s.dv5 } : {}), timings, at: Date.now() });
    Promise.resolve(io.write(io.file(), text)).catch(() => {});
  } catch {}
};

let support = null; // resolved value, once known
let supportP = null;
// Not a word on what this ffmpeg can do, but on the minute it was asked in (the machine was busy):
// asked again in a quiet one, until there is an answer, or no film here would have its colours
// before the next start. Nobody waits for it.
const passing = (r) => !!r && !r.ok && (!!r.unsure || !/^(filters missing|no )/.test(r.why));
/** An HDR film that gets no colours just now and may get them later: nothing made of it now is to be kept. */
const notNow = (f) => passing(support) || (hdrKind(f) === "dv5" && passing(support && support.dv5));
const AGAIN_MS = 5 * 60 * 1000;
let againT = null;
const askAgain = () => {
  clearTimeout(againT);
  againT = setTimeout(async () => {
    if (viewersEncode()) return askAgain();
    if (passing(support)) supportP = Promise.resolve(await askSupport());
    else if (support && passing(support.dv5)) await askDv5(support);
  }, AGAIN_MS);
  againT.unref?.();
};
// A timing taken beside somebody's encode takes their cores, and reads low.
const viewersEncode = () => { try { return require("./cpuwork").viewer.busy(); } catch { return false; } };
const measureSupport = async () => {
  const text = await io.filters();
  const zscale = text !== null && /^\s*\S+\s+zscale\s/m.test(text);
  const tonemap = text !== null && /^\s*\S+\s+tonemap\s/m.test(text);
  // (`unsure`: ffmpeg did not answer at all: reported, never remembered)
  if (!zscale || !tonemap) return { ok: false, zscale, tonemap, mpps: 0, why: "filters missing", ...(text === null ? { unsure: true } : {}) };
  // Prove both chains run, and time the filter: the long run minus the
  // short one cancels process start-up. The HLG run is the short one.
  const short = await io.runChain("hlg", CAL_SHORT);
  const long1 = short === null ? null : await io.runChain("pq", CAL_LONG);
  const long2 = long1 === null ? null : await io.runChain("pq", CAL_LONG);
  if (short === null || long1 === null || long2 === null) return { ok: false, zscale, tonemap, mpps: 0, why: "chain failed" };
  const ms = Math.max(1, Math.min(long1, long2) - short);
  const mpps = ((CAL_LONG - CAL_SHORT) * CAL_W * CAL_H) / 1e6 / (ms / 1000);
  return { ok: true, zscale, tonemap, mpps: Math.round(mpps) };
};
const askSupport = () =>
  (async () => {
    if (!config.FFMPEG) return { ok: false, zscale: false, tonemap: false, mpps: 0, why: "no ffmpeg" };
    const kept = await remembered();
    if (kept) {
      timings = Number.isInteger(kept.timings) && kept.timings > 0 ? kept.timings : 1;
      return kept.ok
        ? { ok: true, zscale: !!kept.zscale, tonemap: !!kept.tonemap, mpps: kept.mpps, ...(kept.dv5 ? { dv5: kept.dv5 } : {}), remembered: true }
        : { ok: false, zscale: !!kept.zscale, tonemap: !!kept.tonemap, mpps: 0, why: kept.why || "filters missing", remembered: true };
    }
    const s = await measureSupport();
    timings = 1;
    remember(s);
    return s;
  })().then((s) => {
    if (passing(s)) askAgain();
    if (passing(s) && passing(support)) return support; // (said once)
    support = s;
    const eg = (w, h, oh) => predictSpeed({ width: w, height: h, outHeight: oh, fps: 24, mpps: s.mpps }).toFixed(1);
    console.log(
      s.ok
        ? `[tonemap] HDR tone mapping available — ${s.mpps} MP/s${s.remembered ? " (timed on an earlier start)" : ""}; at 24fps: 2160p→1080p ${eg(3840, 2160, 0)}x, 1080p→1080p ${eg(1920, 1080, 0)}x, 2160p→720p ${eg(3840, 2160, 720)}x (needs ${MIN_SPEED}x)`
        : `[tonemap] HDR tone mapping unavailable (${s.why}; zscale=${s.zscale}, tonemap=${s.tonemap}) — HDR re-encodes stay as they were`,
    );
    return s;
  });
const probeSupport = () => supportP || (supportP = askSupport());
const supportNow = () => support;

// The same two questions about profile 5's chain, asked when the first such film is:
// does it run here, and how fast is it BESIDE the chain above. The two are timed in turns,
// so a machine that is busy just then slows both and the share stays true. The
// picture is noise: a grey one would never leave the table's first few cells, and the
// table is bigger than most L2 caches. Kept in the same file.
const NOISE = `color=c=gray:s=${CAL_W}x${CAL_H}:r=24,format=yuv420p10le,noise=alls=100,loop=-1:1`;
let dv5P = null;
const measureDv5 = async () => {
  const text = await io.filters();
  const missing = dv5.FILTERS.filter((f) => !new RegExp(`^\\s*\\S+\\s+${f}\\s`, "m").test(text || ""));
  if (missing.length) return { ok: false, why: `no ${missing.join(", ")}`, ...(text === null ? { unsure: true } : {}) };
  const film = await dv5.plain();
  const vf = dv5.chain({ scale: "null", film, lut: await dv5.lutFile(film.peak) });
  const ms = {};
  for (const frames of [CAL_SHORT, CAL_LONG, CAL_LONG]) {
    for (const [kind, o] of [["dv5", { src: NOISE, vf }], ["pq", { src: NOISE }]]) {
      const t = await io.runChain(kind, frames, o);
      if (t === null) return { ok: false, why: "chain failed" };
      const k = `${kind}:${frames}`;
      ms[k] = Math.min(t, ms[k] || Infinity); // (of the two long ones, the faster)
    }
  }
  const took = (kind) => Math.max(1, ms[`${kind}:${CAL_LONG}`] - ms[`${kind}:${CAL_SHORT}`]);
  return { ok: true, speed: Math.round((took("pq") / took("dv5")) * 100) / 100 };
};
const askDv5 = (s) =>
  measureDv5().catch((e) => ({ ok: false, why: e.message })).then((r) => {
    dv5P = null;
    if (passing(r)) askAgain();
    if (passing(r) && passing(s.dv5)) return s.dv5; // (said once)
    s.dv5 = r;
    remember(s);
    console.log(r.ok ? `[tonemap] Dolby Vision profile 5 available — ${r.speed}x the speed of the HDR10 chain` : `[tonemap] Dolby Vision profile 5 unavailable (${r.why}) — those re-encodes stay as they were`);
    return r;
  });
const probeDv5 = async () => {
  const s = await probeSupport();
  if (!s.ok) return { ok: false, why: s.why };
  return s.dv5 || dv5P || (dv5P = askDv5(s));
};

// What decide() needs for a profile 5 film ({ film, lut }: its curves and the fixed
// table), or null: another kind of source, a chain that does not run here, or a film
// whose RPU says other colours. Never rejects.
//   http   a torrent stream: its curves cannot be read ahead, so it gets the colours
//          without them (too bright and tinted, but no longer green and purple)
//   whole  nobody is waiting: the curves of the whole film
//   picture  one frame of it: the curves that are here already (`early` when there are none)
const DV5_WAIT_MS = 4000;
// Curves that could not be read just now (the drive went away, ffmpeg was stopped): the colours
// without them, near and no more, where the film would be green and purple until it is asked again.
const near = async () => {
  const film = { ...(await dv5.plain()), early: true };
  return { film, lut: await dv5.lutFile(film.peak) };
};
const dv5Ready = async (f, input, { http = false, whole = false, picture = false } = {}) => {
  if (!enabled() || hdrKind(f) !== "dv5") return null;
  try {
    // (side by side: the first film ever waits for the timing as well)
    const reading = http ? dv5.plain() : picture ? dv5.curvesHere(input) : dv5.curvesOf(input, { waitMs: whole ? 0 : DV5_WAIT_MS });
    reading.catch(() => {});
    if (!(await probeDv5()).ok) return null;
    const film = await reading;
    return film && { film, lut: await dv5.lutFile(film.peak) };
  } catch (e) {
    console.warn(`[dv5] ${path.basename(input)}: ${e.message}`);
    return near().catch(() => null);
  }
};

// One timing is one moment: a host that was busy for those two seconds would call
// itself slow (173 MP/s with other work running, 235 idle). Timed again later, the
// FASTEST answer is kept: the question is what the host can do. Once enough timings
// are in, nothing is run.
const recalibrate = async () => {
  const s = await probeSupport();
  if (!s.ok) return s;
  // settled: what this host can do is known, nothing is run (see above)
  if (timings >= SETTLED_AFTER) return s;
  // (not counted as a timing, so it is taken on a later, quieter start)
  if (viewersEncode()) return s;
  const short = await io.runChain("hlg", CAL_SHORT);
  const long = short === null ? null : await io.runChain("pq", CAL_LONG);
  if (short === null || long === null) return s;
  const mpps = Math.round(((CAL_LONG - CAL_SHORT) * CAL_W * CAL_H) / 1e6 / (Math.max(1, long - short) / 1000));
  if (mpps > s.mpps) {
    console.log(`[tonemap] re-timed: ${s.mpps} → ${mpps} MP/s`);
    s.mpps = mpps;
  }
  timings++;
  remember(s);
  return s;
};

// Called once the server is up (remux.bootSweep): not at module load (the tests load
// these modules), and not in the first seconds of boot, where a machine busy
// scanning would measure itself slow.
let warmed = false;
const warmUp = () => {
  if (warmed || !enabled() || !config.FFMPEG || !config.MEASURE) return;
  warmed = true;
  setTimeout(() => { probeSupport(); }, 15000).unref?.();
  for (const ms of [90000, 300000]) setTimeout(() => { recalibrate().catch(() => {}); }, ms).unref?.();
};

// ---- what a source is (ffprobe on the file itself) ----

const rate = (s) => {
  const m = /^(\d+)(?:\/(\d+))?$/.exec(String(s || ""));
  if (!m) return null;
  const v = parseInt(m[1], 10) / (m[2] ? parseInt(m[2], 10) : 1);
  return Number.isFinite(v) && v >= 1 && v <= 240 ? v : null;
};

// ffprobe -of json (first video stream) -> the colour facts decide() needs.
const parseProbe = (json) => {
  let j;
  try { j = typeof json === "string" ? JSON.parse(json) : json; } catch { return null; }
  const s = ((j && j.streams) || []).find((x) => !x.codec_type || x.codec_type === "video");
  if (!s) return null;
  let dv = null;
  for (const d of s.side_data_list || []) {
    const type = lower(d.side_data_type);
    if (!type.includes("dovi") && !type.includes("dolby vision")) continue;
    const profile = parseInt(d.dv_profile, 10);
    const compat = parseInt(d.dv_bl_signal_compatibility_id, 10);
    dv = { profile: Number.isFinite(profile) ? profile : null, compat: Number.isFinite(compat) ? compat : null };
  }
  return {
    codec: s.codec_name || null,
    width: s.width || 0,
    height: s.height || 0,
    pixFmt: s.pix_fmt || null,
    transfer: lower(s.color_transfer) || null,
    primaries: lower(s.color_primaries) || null,
    matrix: lower(s.color_space) || null,
    range: lower(s.color_range) || null,
    fps: rate(s.avg_frame_rate) || rate(s.r_frame_rate),
    dv,
    start: parseFloat(j.format && j.format.start_time) || 0, // where the file's own clock begins
  };
};

// ONE probe for the whole server: the quality ladder (ladder.js: size, frame rate,
// profile, level) and the tone mapping here (the colours) ask ffprobe about the same
// source. probeJson() asks for the union of both questions once, and a second caller
// while the first is out, or within SHARED_MS after, gets that answer.
const PROBE_ARGS = [
  "-v", "error",
  "-select_streams", "v:0",
  "-show_entries",
  "stream=codec_type,codec_name,profile,level,width,height,pix_fmt,color_range,color_space,color_transfer,color_primaries,avg_frame_rate,r_frame_rate:stream_side_data=side_data_type,dv_profile,dv_bl_signal_compatibility_id:format=start_time",
  "-of", "json",
];
const SHARED_MS = 60 * 1000;
const shared = new Map(); // `${http}|${input}|${size and date}` -> { at, p: Promise<json|null> }
// ("Get another version" puts the new file under the old one's name, seconds after somebody left it)
const versionOf = (file) => { try { const st = fs.statSync(file); return `${st.size}|${st.mtimeMs}`; } catch { return ""; } };
// -> Promise<the parsed ffprobe JSON, or null>. Never rejects.
const probeJson = (input, { http = false, timeoutMs = null } = {}) => {
  const key = `${http ? 1 : 0}|${input}|${http ? "" : versionOf(input)}`;
  const now = Date.now();
  const hit = shared.get(key);
  if (hit && (hit.pending || now - hit.at < SHARED_MS)) return hit.p;
  const rec = { at: now, pending: true, p: null };
  rec.p = new Promise((resolve) => {
    if (!config.FFPROBE) return resolve(null);
    execFile(
      config.FFPROBE,
      // Over our own blocking torrent route: the same bounds streamprobe.js uses, so a
      // slow swarm cannot hold a stream's start for long; the header passes the sign-in
      // wall (lib/internalpass.js).
      [...PROBE_ARGS, ...(http ? ["-probesize", "16M", "-analyzeduration", "10M", ...require("../lib/internalpass").ffArgs()] : []), input],
      { windowsHide: true, timeout: timeoutMs || (http ? 8000 : 5000), maxBuffer: 1024 * 1024 },
      (err, out) => {
        if (err) return resolve(null);
        try { resolve(JSON.parse(String(out || ""))); } catch { resolve(null); }
      },
    );
  }).then((j) => {
    rec.pending = false;
    rec.at = Date.now();
    if (!j) shared.delete(key); // a failure is not shared: each caller keeps its own failure memory
    return j;
  });
  if (shared.size > 200) for (const [k, v] of shared) if (!v.pending && Date.now() - v.at > SHARED_MS) shared.delete(k);
  shared.set(key, rec);
  return rec.p;
};
const probeVideo = (input, { http = false } = {}) => probeJson(input, { http }).then((j) => (j ? parseProbe(j) : null));

const facts = new Map(); // key -> facts (a source's colours do not change)
const failed = new Map(); // key -> failedAt
const inflight = new Map(); // key -> promise
const FAIL_TTL = 60 * 1000;

// The colour facts for a source that is about to be re-encoded, or null when tone
// mapping is off / impossible here / the probe failed: encode it without the filter.
// A profile 5 film's tables come with them (dv5Ready takes the options), asked for each
// time: the first start may have been given only half of its curves. Never rejects.
const sourceFacts = (key, input, opts) =>
  colourFacts(key, input, opts).then(async (f) => {
    if (hdrKind(f) === "dv5") f.dv5 = await dv5Ready(f, input, opts);
    return f;
  });
// A film of the library: the ladder keeps them on disk (ladder.js; looked up when its page was
// opened), and nobody waits for a probe, nor goes without its colours because a busy machine let
// that one run out of time. `key` is `${input}:${its mtime}` then.
const lookAt = async (key, input, opts) => {
  const id = opts && opts.http ? null : require("./scanner").idForPath(input);
  const f = id && require("./ladder").known(`${id}-${Math.floor(key.slice(input.length + 1))}`);
  return f && f.start !== undefined ? { ...f } : probeVideo(input, opts); // (kept before 1.16.0: without its start)
};
const colourFacts = (key, input, opts) => {
  if (!enabled()) return Promise.resolve(null);
  if (facts.has(key)) return Promise.resolve(facts.get(key));
  if (Date.now() - (failed.get(key) || 0) < FAIL_TTL) return Promise.resolve(null);
  let p = inflight.get(key);
  if (p) return p;
  p = probeSupport()
    .then((s) => (s.ok ? lookAt(key, input, opts) : null))
    .then((f) => {
      inflight.delete(key);
      if (f) {
        if (facts.size > 500) facts.clear();
        facts.set(key, f);
      } else if (support && support.ok) {
        if (failed.size > 500) failed.clear();
        failed.set(key, Date.now());
      }
      return f;
    })
    .catch(() => {
      inflight.delete(key);
      return null;
    });
  inflight.set(key, p);
  return p;
};

// For pictures and copies nobody waits for in real time: `scale`, and for an HDR file its
// colours mapped after it. Null: HDR, and it cannot be mapped here. `from`: where the job
// starts in the file, in seconds; `whole`: it is worth reading all of a profile 5 film first, and
// near is not good enough: null then, too.
const mapped = async (file, scale, { from = 0, whole = false } = {}) => {
  const { vf, early } = await mapping(file, scale, from, { whole });
  return whole && early ? null : vf;
};
const mapping = async (file, scale, from, o) => {
  const v = (require("./metadata").getCached(file) || {}).video;
  if (v && !v.hdr) return { vf: scale };
  const { mtimeMs } = await fs.promises.stat(file);
  const f = await colourFacts(`${file}:${Math.floor(mtimeMs)}`, file, o);
  if (!f && v && v.hdr) return { vf: null, early: enabled() && ((await probeSupport()).ok || notNow()) }; // (it could not be looked at just now)
  if (!f || !isHdr(f)) return { vf: v && v.hdr ? null : scale };
  if (f.veto) return { vf: null };
  // (its own answer, not the one a stream of the same film goes by)
  const film = hdrKind(f) === "dv5" ? await dv5Ready(f, file, o) : null;
  return { vf: decide({ ...f, dv5: film, scale, available: await probeSupport(), force: true, from }).vf, early: film ? !!film.film.early : notNow(f) };
};
/** For one frame of a film → { vf, early }. `early`: its colours are not right yet (a profile 5
 *  film's curves are still to be read; this ffmpeg did not answer in a busy minute): not a picture
 *  to keep. */
const picture = (file, scale, from) => mapping(file, scale, from, { picture: true });

// For a call site: the -vf for this job (starting with the job's own scale filter),
// or null to leave the job exactly as it was. Logs what it did for an HDR source,
// once per decision (every piece of a film asks again).
const said = new Map(); // film and size -> the last line
const vfFor = (f, { scale, outHeight = 0, busy = false, label = "", from = null } = {}) => {
  if (!f || f.veto) return null;
  const d = decide({ ...f, scale, outHeight, busy, from, available: support });
  if (d.kind) {
    const sp = d.speed != null ? ` (predicted ${d.speed.toFixed(1)}x real time)` : "";
    const line = d.vf
      ? `[tonemap] ${d.kind.toUpperCase()} → SDR ${label}${sp}`
      : `[tonemap] ${d.kind.toUpperCase()} left untouched ${label}: ${d.why}${sp}`;
    if (said.get(`${outHeight} ${label}`) !== line) console.log(line);
    if (said.size > 500) said.clear();
    said.set(`${outHeight} ${label}`, line);
  }
  return d.vf;
};

// Safety net. A tone-mapped job that exits with a FILTER error would fail the same
// way on every retry: a title that plays grey without the filter and not at all with
// it. The first such failure switches tone mapping off for that source until
// restart. Failures that are not about the filters (a torrent's bad piece, a kill)
// change nothing. (True for every job that failed on them, also when another said so first: two
// pictures of one film fail side by side, and each has to be made again without them.)
const veto = (f, stderr) => {
  if (!f || !/zscale|tonemap|lut[13]d|filter/i.test(String(stderr || ""))) return false;
  if (!f.veto) console.log("[tonemap] the filter chain failed on this source — plain encode from now on");
  f.veto = true;
  return true;
};

// The same for a job that has only the file: a copy made for a phone.
// (every record of the file: a stream and a picture of it each keep their own)
const vetoFile = (file, stderr) => [...facts].filter(([key, f]) => key.startsWith(`${file}:`) && veto(f, stderr)).length > 0;

module.exports = {
  mapped,
  picture,
  veto,
  vetoFile,
  isHdr,
  notNow,
  hdrKind,
  filterFor,
  decide,
  predictSpeed,
  outDims,
  probeSupport,
  probeDv5,
  dv5Ready,
  supportNow,
  recalibrate,
  warmUp,
  parseProbe,
  probeVideo,
  probeJson,
  sourceFacts,
  vfFor,
  enabled,
  _internals: {
    tonemapChain, defaultScale, REF_MPPS, MIN_SPEED, SETTLED_AFTER, CAL_SHORT, CAL_LONG, CAL_W, CAL_H, io,
    // tests: a new start of the server (what is in memory forgotten, the file kept)
    restart: () => { clearTimeout(againT); support = null; supportP = null; dv5P = null; timings = 0; },
  },
};
