// Automatic intro + credits detection for library shows. An intro is the one stretch
// of audio that repeats in every episode of a season; the credits are the one that
// repeats at the end. So each episode's head and tail is decoded, fingerprinted and
// compared (introprint.js). An intro sits in the first 25% (at most HEAD_MAX_S),
// credits start inside the last four minutes.
// The other sources: titled chapter markers win outright; the public databases
// (skipsegments.js, `db`) fill what the file can't answer, recaps and previews
// included; the picture (creditscv.js, `cv`) has its own opinion of the credits.
// chooseIntro / chooseCredits / chooseRecap fuse them; a manual mark
// (lib/introstore) beats them all.
// Runs in the background after enrichment, one episode at a time, cached per file
// (id + mtime) in data/intro-auto.json.
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const config = require("../config");
const scanner = require("./scanner");
const metadata = require("./metadata");
const { JsonStore } = require("../lib/jsonstore");

const cpuwork = require("./cpuwork");
const creditscv = require("./creditscv");
const introprint = require("./introprint");
const printPool = require("./introprint-pool");
const recaprules = require("./recaprules");
const store = new JsonStore(path.join(config.DATA_DIR, "intro-auto.json"), {});
const prints = new JsonStore(path.join(config.DATA_DIR, "intro-prints.json"), {});

const HEAD_MAX_S = 900; // the intro is looked for in the first quarter, at most 15 minutes (Silo's comes 10 min in)
const HEAD_FIRST_S = 300; // urgent: the first five minutes are read first
const TAIL_S = 240; // the last four minutes
const INTRO_MIN_S = 8; // a title card — when two comparisons agree, or a known intro answers
const INTRO_LONE_MIN_S = 15; // what one comparison must find to be believed on its own
const INTRO_MAX_S = 180;
const PRINT_MARGIN_S = 5; // a known intro is kept with this much either side
const CHAPTER_MARGIN_S = 20; // ... more when a chapter said where it is (its edges are the picture's, not the sound's)
const PRINTS_PER_SHOW = 8; // a theme per season, short and long versions
const SIBLINGS = 3;
const URGENT_SIBLINGS = 2;
const COPIES_SKIPPED = 3; // at most this many copies of an episode passed over for the next sibling
const WHOLE_MAX_S = 3 * 3600; // the recap check reads a whole episode, never more than this
const CREDITS_MIN_S = 20;

// ---------- the picture's opinion ----------
// Audio says where the end music starts; the credits start where the picture goes to
// them. ffmpeg's blackdetect over a short window after the audio's answer finds the
// cut (or fade) to black that opens a credit roll. The start only ever moves LATER,
// by at most CREDITS_SNAP_S, and only onto a black segment that begins after the
// audio's answer; a show whose credits run over the picture keeps the audio's
// answer.
const CREDITS_SNAP_S = 28;
const parseBlackdetect = (stderr) => {
  const out = [];
  const re = /black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)/g;
  let m;
  while ((m = re.exec(String(stderr || "")))) out.push({ start: parseFloat(m[1]), end: parseFloat(m[2]) });
  return out;
};
// `at`: the audio's answer, in the same clock as the segments. Returns the
// better start, or null for "no opinion".
const snapToBlack = (segments, at, maxLater = CREDITS_SNAP_S) => {
  for (const b of segments) {
    if (b.start <= at + 0.6 && b.end >= at - 0.2) return null; // already in black: the audio was right
  }
  const next = segments.find((b) => b.start > at + 0.6 && b.start <= at + maxLater);
  return next ? next.start : null;
};
// (`threads`: two unless told: a 4K picture decoded on all twelve of a PC's is 620 MB,
// on two 240, for a third less work, and six episodes may be at it side by side)
const blackSegments = (file, from, length, threads = 2) =>
  new Promise((resolve) => {
    const args = [
      "-hide_banner", "-nostats", "-nostdin", "-v", "info",
      "-threads", String(threads),
      "-ss", String(Math.max(0, from)), "-i", file, "-t", String(length),
      "-an", "-sn",
      // a thumbnail-sized picture at 5 fps is all the detector needs
      "-vf", "fps=5,scale=160:-2,blackdetect=d=0.3:pic_th=0.92:pix_th=0.12",
      "-f", "null", "-",
    ];
    const child = execFile(config.FFMPEG, args, { encoding: "utf-8", maxBuffer: 8 * 1024 * 1024, windowsHide: true, timeout: 90000, killSignal: "SIGKILL" }, (err, stdout, stderr) => {
      resolve(parseBlackdetect(stderr));
    });
    cpuwork.background.lower(child);
  });
const refineCreditsByPicture = async (file, start, duration, threads = 2) => {
  try {
    const from = Math.max(0, start - 2);
    const length = Math.min(CREDITS_SNAP_S + 6, Math.max(4, duration - from));
    const segs = await blackSegments(file, from, length, threads);
    const snapped = snapToBlack(segs, start - from);
    return snapped == null ? null : Math.min(duration - 5, from + snapped);
  } catch {
    return null;
  }
};

// The credits' first CARD: some shows put an episode's own card ("Written by …
// Directed by") up before the end theme. So, from the audio's answer, look back a
// few seconds for a STILL picture that is not black and runs up to it (but for a
// beat of black between): the credits start where it comes in. Only ever earlier, by
// at most CARD_BACK_S; a picture that moves, or black, is no card.
const CARD_BACK_S = 8;
const CARD_FPS = 5;
const STILL = 0.5; // mean change per pixel between two frames of a card (a card: 0.0-0.1; slow animation: 1-3)
const CW = 64;
const CH = 36;
const cardFrames = (file, from, length, threads = 2) =>
  new Promise((resolve) => {
    const args = ["-hide_banner", "-nostats", "-nostdin", "-v", "error", "-threads", String(threads),
      "-ss", String(Math.max(0, from)), "-i", file, "-t", String(length), "-an", "-sn",
      "-vf", `fps=${CARD_FPS},scale=${CW}:${CH},format=gray`, "-f", "rawvideo", "-"];
    const child = execFile(config.FFMPEG, args, { encoding: "buffer", maxBuffer: 16 * 1024 * 1024, windowsHide: true, timeout: 60000, killSignal: "SIGKILL" }, (err, stdout) => {
      const n = stdout ? Math.floor(stdout.length / (CW * CH)) : 0;
      const frames = [];
      for (let i = 0; i < n; i++) frames.push(stdout.subarray(i * CW * CH, (i + 1) * CW * CH));
      resolve(frames);
    });
    cpuwork.background.lower(child);
  });
// frames (gray CWxCH) from `from`; `at` the audio's answer, in seconds from
// `from`. -> seconds from `from` where the card comes in, or null.
const findCard = (frames, at) => {
  const mean = (f) => { let s = 0; for (let i = 0; i < f.length; i++) s += f[i]; return s / f.length; };
  const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
  const end = Math.min(frames.length - 1, Math.round(at * CARD_FPS));
  // back from the audio's answer, over at most three and a half seconds of
  // change (a fade, a beat of black), to a still picture
  let last = end;
  while (last > 0 && end - last <= CARD_FPS * 3.5 && !(diff(frames[last], frames[last - 1]) < STILL && mean(frames[last]) >= 24)) last--;
  if (end - last > CARD_FPS * 3.5 || last <= 0) return null;
  let first = last;
  while (first > 0 && diff(frames[first], frames[first - 1]) < STILL) first--;
  if ((last - first + 1) / CARD_FPS < 1.5) return null; // not a card: it moves
  if (mean(frames[first]) < 24) return null; // black is not a card
  // where it comes in (a cut, at five pictures a second)
  return first / CARD_FPS;
};
const refineCreditsByCard = async (file, start, threads = 2) => {
  try {
    const from = Math.max(0, start - CARD_BACK_S);
    const frames = await cardFrames(file, from, start - from + 1, threads);
    const t = frames.length ? findCard(frames, start - from) : null;
    return t == null ? null : from + t;
  } catch {
    return null;
  }
};

// Titled chapters, when the release carries them.
const chaptersOf = async (file) => {
  const r = await require("../lib/spawner").run(config.FFPROBE, ["-v", "error", "-show_chapters", "-of", "json", file], { timeoutMs: 15000, maxBuffer: 4 * 1024 * 1024, name: "chapters" });
  try {
    return (JSON.parse(r.stdout).chapters || []).map((c) => ({
      start: parseFloat(c.start_time) || 0,
      end: parseFloat(c.end_time) || 0,
      title: String((c.tags && c.tags.title) || ""),
    }));
  } catch {
    return [];
  }
};

// What a release calls the opening titles, the plainest name first: where one has both
// ("Intro", "OP", "Part A": most anime), the "Intro" is the scene before the titles.
// (An "Opening Scene", a "Cold Opening" are never the titles.)
const INTRO_CHAPTERS = [
  /\b(op\d?|opening (credits|titles?|theme|song)|main titles?|title sequence|theme song)\b/i,
  /(?<!\bcold )\bopening\b(?! scene)/i,
  /\bintro\b/i,
];
const fromChapters = (chapters, duration) => {
  const sized = chapters.filter((c) => c.end - c.start >= 5 && c.end - c.start <= 240);
  const intro = INTRO_CHAPTERS.map((name) => sized.find((c) => name.test(c.title))).find(Boolean);
  const credits = chapters.find((c) => /\b(credits|ending|ed|outro)\b/i.test(c.title) && (!duration || c.start > duration * 0.6));
  return {
    intro: intro ? { start: intro.start, end: intro.end } : null,
    credits: credits ? { start: credits.start } : null,
  };
};

// ---------- the season pass ----------
// One stat per file per run: several passes ask for every episode's date. run()
// opens the memo and drops it when it ends; outside a run every call reads the disk.
let mtimeMemo = null;
const mtimeOf = (p) => {
  // the scanner's last walk dated every library video (at most one rescan old): no
  // stat at all for a pass over a settled library. It comes before the memo: a run can
  // take days, and a file may be replaced in them.
  const walked = scanner.walkedStat ? scanner.walkedStat(p) : null;
  if (walked) return Math.floor(walked.mtimeMs);
  if (mtimeMemo && mtimeMemo.has(p)) return mtimeMemo.get(p);
  let m = 0;
  try { m = Math.floor(fs.statSync(p).mtimeMs); } catch { m = 0; }
  if (mtimeMemo) mtimeMemo.set(p, m);
  return m;
};

// An episode the analysis could say NOTHING about (its sound could not be decoded,
// or is too short to fingerprint) gets a record that says so (`none`), or it would be
// read again after every scan; so does one of whose two ends only one could be read.
// Tried again after NONE_RETRY_MS (a decode can fail for a passing reason) or when the
// file changes.
const NONE_RETRY_MS = 7 * 24 * 3600 * 1000;
const triedLately = (have, now = Date.now()) => !!have.tried && now - have.tried <= NONE_RETRY_MS; // (write)
// Does this episode need the audio pass now?
const analysisDue = (have, mtime, now = Date.now()) => {
  if (!have || have.mtime !== mtime) return true;
  if (triedLately(have, now)) return false;
  if (have.v !== ANALYSIS_V) return true;
  if (have.checkDue || have.creditsDue || recapMoved(have)) return true;
  return !!have.none && now - (have.at || 0) > NONE_RETRY_MS;
};
// The file an episode has now is still the one dated `mtime`: a round lists its work and
// is at it for hours, and what it read of a file that has been replaced since must not
// be written over what is on file about the new one.
const sameFile = (id, mtime) => { const e = scanner.resolve(id); return !!e && mtimeOf(e.path) === mtime; };
// Its library folder cannot be read now (an unplugged drive): a read that failed says
// nothing about the file.
const away = (id) => { try { return require("../lib/libroots").under(scanner.resolve(id).path); } catch { return false; } };
// A read of the sound that failed is noted, unless it was an urgent one (its time is
// short), its drive is away, or a viewer's encoder has the machine: the next pass reads it.
const noteFailure = (id, cache) => !cache.urgent && !away(id) && !cpuwork.viewer.busy();
// The record for "looked, nothing to say", or null when what is on file for this
// very file already holds an answer: that is never replaced by nothing.
const noneRecord = (have, mtime, now = Date.now()) => {
  const same = have && have.mtime === mtime ? have : null;
  if (same && (same.intro || same.credits)) return null;
  return { mtime, at: now, v: ANALYSIS_V, intro: null, credits: null, source: null, none: true, ...(same && same.db ? { db: same.db } : {}), ...(same && same.cv ? { cv: same.cv } : {}) };
};

// ---------- reading an episode ----------
// What one analysis read of a file, kept for the comparisons that follow: a pass
// keeps one per show (cleared after it), an urgent job its own.
//   head: the fingerprint (introprint.js) of the first `headLen` s
//   tail: the same of the last four minutes
// Episodes analysed side by side want the same neighbours at the same moment: a stretch
// being read already (cache.reading) is waited for, not read again. An episode is compared
// with the ones around it, so the last CACHE_FILES are enough for a show of a thousand.
const CACHE_FILES = 48;
const readOnce = (cache, stretch, read) => {
  if (!cache.reading) cache.reading = new Map();
  if (!cache.reading.has(stretch)) cache.reading.set(stretch, read().finally(() => cache.reading.delete(stretch)));
  return cache.reading.get(stretch);
};
const remember = (cache, file, part) => {
  const rec = { ...(cache.get(file) || {}), ...part };
  cache.delete(file); // (the last one used stands last)
  cache.set(file, rec);
  if (cache.size > CACHE_FILES) cache.delete(cache.keys().next().value);
  return rec;
};
const headLimit = (duration) => Math.min(HEAD_MAX_S, Math.max(60, duration * 0.25));
const headOf = async (cache, file, duration, seconds = headLimit(duration)) => {
  const c = cache.get(file) || {};
  if (c.headLen != null && c.headLen >= seconds - 0.5) return c.head;
  return readOnce(cache, `head ${seconds} ${file}`, async () => {
    // (decoded and fingerprinted in a helper process: introprint-pool.js)
    const head = await printPool.read(file, 0, seconds, { urgent: !!cache.urgent });
    remember(cache, file, { head, headLen: seconds });
    return head;
  });
};
const tailOf = async (cache, file, duration) => {
  const c = cache.get(file) || {};
  if ("tail" in c) return c;
  return readOnce(cache, `tail ${file}`, async () => {
    const tailStart = duration > TAIL_S + 30 ? Math.max(0, duration - TAIL_S) : 0;
    const tail = duration > TAIL_S + 30 ? await printPool.read(file, tailStart, TAIL_S, { urgent: !!cache.urgent }) : null;
    return remember(cache, file, { tail, tailStart });
  });
};
// The whole of an episode (the recap check: is this the episode before,
// heard again?). Only ever asked for an episode that has a recap to check.
const wholeOf = async (cache, file, duration) => {
  const c = cache.get(file) || {};
  if ("whole" in c) return c.whole;
  return readOnce(cache, `whole ${file}`, async () => {
    const whole = await printPool.read(file, 0, Math.min(duration + 5, WHOLE_MAX_S));
    remember(cache, file, { whole });
    return whole;
  });
};

// Where an episode sits in the library: { show, season, ep } or null.
const locate = (episodeId) => {
  for (const show of scanner.index.shows || []) {
    for (const season of show.seasons || []) {
      const ep = (season.episodes || []).find((e) => e.id === episodeId);
      if (ep) return { show, season, ep };
    }
  }
  return null;
};
// Everything an analysis needs about one episode, or null. The length comes from the
// library's probe, or, for a download that landed a moment ago, from a probe now.
const contextOf = async (episodeId, at = locate(episodeId)) => {
  if (!at) return null;
  const entry = scanner.resolve(at.ep.id);
  if (!entry) return null;
  let meta = metadata.getCached(entry.path);
  if (!meta || !meta.duration) {
    try { meta = await metadata.probeAsync(entry.path); } catch { meta = null; }
  }
  if (!meta || !meta.duration) return null;
  return { ...at, entry, duration: meta.duration, mtime: mtimeOf(entry.path) };
};

// The episodes this one is compared with: its season's nearest first (an intro can
// change mid-season), then the show's other seasons, nearest first, so a season of
// one still has company.
const num = (x) => Number(x) || 0;
// (the order alone, pure: tools/intro-eval uses it too)
const orderSiblings = (show, season, ep) => {
  const same = (season.episodes || [])
    .filter((e) => e.id !== ep.id)
    .sort((a, b) => Math.abs(num(a.episode) - num(ep.episode)) - Math.abs(num(b.episode) - num(ep.episode)) || num(a.episode) - num(b.episode));
  const others = [];
  for (const s of show.seasons || []) {
    if (s === season) continue;
    const before = num(s.number) < num(season.number);
    for (const e of s.episodes || []) {
      // the previous season's last episodes, the next season's first ones
      others.push({ e, d: Math.abs(num(s.number) - num(season.number)), k: before ? -num(e.episode) : num(e.episode) });
    }
  }
  others.sort((a, b) => a.d - b.d || a.k - b.k);
  return [...same, ...others.map((o) => o.e)];
};
const siblingsOf = (show, season, ep, max) => {
  const out = [];
  for (const e of orderSiblings(show, season, ep)) {
    if (out.length >= max) break;
    const entry = scanner.resolve(e.id);
    const meta = entry && metadata.getCached(entry.path);
    if (!entry || !meta || !meta.duration) continue;
    out.push({ ep: e, entry, duration: meta.duration });
  }
  return out;
};

// Another file of the same episode: a library may hold it in two versions, listed side by
// side under one number.
const isVersion = (season, ep, other) => num(other.episode) === num(ep.episode) && (season.episodes || []).includes(other);

// The first episode of a season to arrive has nobody to be compared with (or only last
// season's, with last season's opening), and nothing is found in it; the ones after it
// are compared with it. So a record that lacks its intro or its credits says how much
// company it had (`company`: up to two of its season, and up to two of the show), and is
// made again when there is more: a few times, not for every episode that comes.
const companyOf = ({ show, season, ep }) => {
  const near = siblingsOf(show, season, ep, 2 + COPIES_SKIPPED).filter((s) => !isVersion(season, ep, s.ep)).slice(0, 2);
  return near.length + near.filter((s) => (season.episodes || []).includes(s.ep)).length;
};
const wasAlone = (have, ctx) => {
  if (have.none || (have.intro && have.credits)) return false;
  // (records from before `company`: only one that was compared with nobody, or with one)
  const had = have.company != null ? have.company : have.intro || have.compared >= 2 ? 4 : have.compared || 0;
  return had < 4 && !triedLately(have) && had < companyOf(ctx);
};

// ---------- a show's known intros (introprint templates) ----------
// Kept per show in data/intro-prints.json: the fingerprint of an intro that was
// found (a few seconds either side included), so a new episode can be matched on its
// own, in seconds. Trust: "chapters" (the release titled it), "confirmed" (two
// comparisons or more agreed), "pair" (one comparison: used, but it takes the
// company of another to win, and is replaced by a confirmed one).
const RANK = { pair: 0, confirmed: 1, chapters: 2 };
// A known intro carries, beside its fingerprint, WHERE in it the intro is (`in`:
// [start, end] s, in the slice's own clock): the margins either side are that
// episode's own sound. An episode that shares a margin too is a copy of the episode
// the intro was learned from: its match is held to those bounds (matchesOf), or the
// intro runs on into the margin and the longer one replaces the known one, 5 s per
// round. Intros kept without bounds are not used (and are learned again).
const boundsOk = (t) => Array.isArray(t.in) && t.in.length === 2 && Number.isFinite(t.in[0]) && Number.isFinite(t.in[1]) && t.in[1] > t.in[0];
const printsOf = (showId) => (prints.data[showId] && Array.isArray(prints.data[showId].prints) ? prints.data[showId].prints.filter(boundsOk) : []);
// A known intro as a comparison: { fp, trusted, kind, bounds, t } or null.
const comparisonOf = (t) => {
  const fp = boundsOk(t) ? introprint.decode(t) : null;
  return fp ? { fp, trusted: RANK[t.trust] >= RANK.confirmed, kind: "known", bounds: { start: t.in[0], end: t.in[1] }, t } : null;
};
const knownIntros = (show, ep, mtime) =>
  printsOf(show.id)
    // (never an episode against its own intro: that only repeats what it said)
    .filter((t) => !(t.from === ep.id && t.mtime === mtime))
    .map(comparisonOf)
    .filter(Boolean);
// What `head` shares with one comparison, intro-sized: [{ start, end, … }] in head's
// clock. Against a known intro: a match that shares (nearly) all of a margin's sound
// is the episode the intro was learned from, again, and is held to the intro's own
// bounds. Any other match keeps its edges: an episode whose intro starts a little
// before where it was learned shares only that much of a margin, and that is real.
const MARGIN_SHARED = 0.8;
const sharesMargin = (fp, from, to, at0, at1) => {
  // valid frames of fp in [from, to) s, and how many of them lie in [at0, at1]
  let valid = 0;
  let covered = 0;
  const a = Math.max(0, introprint.frameAt(from));
  const b = Math.min(fp.codes.length, introprint.frameAt(to));
  for (let f = a; f < b; f++) {
    if (!fp.valid[f]) continue;
    valid++;
    const t = introprint.timeOf(f);
    if (t >= at0 && t <= at1) covered++;
  }
  return valid >= introprint.FPS && covered / valid >= MARGIN_SHARED;
};
const matchesOf = (head, c, minS) => {
  const found = introprint.match(head, c.fp, { minS });
  if (!c.bounds) return found;
  const out = [];
  const len = introprint.timeOf(c.fp.codes.length);
  for (const m of found) {
    // head time h is the known intro's h + offset / FPS
    const shift = m.offset / introprint.FPS;
    const t0 = m.start + shift;
    const t1 = m.end + shift;
    const copy = sharesMargin(c.fp, 0, c.bounds.start, t0, t1) || sharesMargin(c.fp, c.bounds.end, len, t0, t1);
    const start = copy ? Math.max(m.start, c.bounds.start - shift) : m.start;
    const end = copy ? Math.min(m.end, c.bounds.end - shift) : m.end;
    if (end - start >= minS) out.push({ ...m, start, end, ...(copy ? { copy: true } : {}) });
  }
  return out.sort((x, y) => y.end - y.start - (x.end - x.start));
};
// Fold an intro just found (its fingerprint slice) into a show's list of
// known ones. Pure: -> { list, changed }. `meta`: { trust, len, from, mtime, season }.
const mergePrints = (known, slice, meta) => {
  const list = known.slice();
  const rec = { ...introprint.encode(slice), ...(slice.at ? { in: [round2(slice.at.start), round2(slice.at.end)] } : {}), ...meta, at: meta.at || Date.now(), uses: 1 };
  // the same intro as one already known?
  const same = list.findIndex((t) => {
    const fp = introprint.decode(t);
    return !!fp && introprint.match(slice, fp, { minS: Math.min(INTRO_MIN_S, meta.len / 2) }).length > 0;
  });
  if (same < 0) {
    list.push(rec);
    // the weakest, least used, oldest goes
    list.sort((a, b) => RANK[b.trust] - RANK[a.trust] || (b.uses || 0) - (a.uses || 0) || (b.at || 0) - (a.at || 0));
    list.length = Math.min(list.length, PRINTS_PER_SHOW);
    return { list, changed: list.includes(rec) };
  }
  const t = list[same];
  const better = RANK[meta.trust] > RANK[t.trust] || (RANK[meta.trust] === RANK[t.trust] && meta.len > (t.len || 0) + 2);
  if (!better) { t.uses = (t.uses || 0) + 1; return { list: known, changed: false }; } // (counted, not worth a write)
  list[same] = { ...rec, uses: (t.uses || 0) + 1 };
  return { list, changed: true };
};
// (`at`: where the intro is in the slice's own clock — its first frame is
// head frame `from`, so every time in it is head time less from / FPS)
const sliceFor = (head, intro, margin = PRINT_MARGIN_S) => {
  const slice = introprint.cut(head, intro.start - margin, intro.end + margin);
  if (slice.codes.length < introprint.FPS * INTRO_MIN_S) return null;
  const from = Math.max(0, introprint.frameAt(intro.start - margin));
  slice.at = { start: intro.start - from / introprint.FPS, end: intro.end - from / introprint.FPS };
  return slice;
};
const learn = (ctx, head, intro, trust, margin = PRINT_MARGIN_S) => {
  if (!head || !intro || !ctx.show || !ctx.show.id) return;
  const slice = sliceFor(head, intro, margin);
  if (!slice) return;
  const len = Math.round((intro.end - intro.start) * 10) / 10;
  const { list, changed } = mergePrints(printsOf(ctx.show.id), slice, { from: ctx.ep.id, mtime: ctx.mtime, season: num(ctx.season.number), trust, len });
  if (!changed) return;
  // (what is known of the databases in this show, scoreSources', stays)
  prints.data[ctx.show.id] = { ...(prints.data[ctx.show.id] || {}), prints: list };
  prints.save({ keys: [ctx.show.id] });
};

// ---------- the intro ----------
// `head` against every comparison: what they agree on (introprint.agree), as {
// start, end, support, trusted } or null.
const introFrom = async (head, comparisons, limitS) => {
  const lists = [];
  for (const c of comparisons) {
    const found = matchesOf(head, c, INTRO_MIN_S).filter((x) => x.end - x.start <= INTRO_MAX_S);
    lists.push({ found, trusted: c.trusted });
    await new Promise((r) => setImmediate(r));
  }
  return lists.length ? introprint.agree(lists, { minS: INTRO_MIN_S, loneMinS: INTRO_LONE_MIN_S, limitS }) : null;
};

// ---------- the databases' intro, heard ----------
// A crowd timestamp is for SOME cut of this episode. When our own comparison found
// no intro, is the stretch the database names heard elsewhere (a known intro, a
// sibling), even a short one? Then it is used, at the edges THIS file's sound gives
// it. Not heard although there were two or more to compare with: not used (a wrong
// cut, or an episode with no intro). Fewer: no opinion.
//   -> { intro: <the database's>, verdict: "heard"|"not heard", fixed } | null
const DB_HEARD_MIN_S = 4;
const checkDbIntro = (head, comparisons, dbIntro) => {
  if (!head || !dbIntro || !Number.isFinite(dbIntro.start) || !Number.isFinite(dbIntro.end)) return null;
  const len = dbIntro.end - dbIntro.start;
  let best = null;
  for (const c of comparisons) {
    for (const m of matchesOf(head, c, DB_HEARD_MIN_S)) {
      const overlap = Math.min(m.end, dbIntro.end) - Math.max(m.start, dbIntro.start);
      if (overlap <= 0 || m.end - m.start > INTRO_MAX_S) continue;
      if (!best || overlap > best.overlap) best = { overlap, m };
    }
  }
  const at = { start: dbIntro.start, end: dbIntro.end };
  if (best && best.overlap >= Math.min(len * 0.5, 8)) return { intro: at, verdict: "heard", fixed: { start: round2(best.m.start), end: round2(best.m.end) } };
  if (comparisons.length >= 2) return { intro: at, verdict: "not heard", fixed: null };
  return null;
};
const round2 = (x) => Math.round(x * 100) / 100;

// The intro of one episode: { intro, head, via, support }. intro null when nothing
// agreed; head null when its sound could not be read.
//   urgent (somebody is about to watch it): a known intro is tried on the
//   first five minutes alone, then on the whole head; siblings only when no
//   known intro answers, two of them and not three.
const analyzeIntro = async (ctx, cache, { urgent = false } = {}) => {
  const { show, season, ep, entry, duration } = ctx;
  const limitS = headLimit(duration);
  const known = knownIntros(show, ep, ctx.mtime);
  if (urgent && known.length && limitS > HEAD_FIRST_S + 30) {
    const early = await headOf(cache, entry.path, duration, HEAD_FIRST_S);
    if (early) {
      const r = await introFrom(early, known, HEAD_FIRST_S);
      // (an intro running past the end of what was read is read in full below)
      if (r && r.trusted && r.end < HEAD_FIRST_S - 5) return { intro: r, head: early, via: "known", comparisons: known };
    }
  }
  const head = await headOf(cache, entry.path, duration, limitS);
  if (!head) return { intro: null, head: null, comparisons: [] };
  if (urgent && known.length) {
    const r = await introFrom(head, known, limitS);
    if (r && r.trusted) return { intro: r, head, via: "known", comparisons: known };
  }
  const comparisons = [...known];
  // (a sibling that is this very recording — a copy, the other version —
  // is passed over for the next one: it shares the scene after the intro)
  const want = urgent ? URGENT_SIBLINGS : SIBLINGS;
  let siblings = 0;
  for (const s of siblingsOf(show, season, ep, want + COPIES_SKIPPED)) {
    if (siblings >= want) break;
    const fp = await headOf(cache, s.entry.path, s.duration);
    if (!fp || introprint.sameRecording(head, fp)) continue;
    comparisons.push({ fp, trusted: false, kind: "sibling" });
    siblings++;
  }
  const r = await introFrom(head, comparisons, limitS);
  // (learned from whenever siblings took part — a longer version of a known
  // intro replaces the shorter one)
  return { intro: r, head, via: r ? (r.others > 0 ? "siblings" : "known") : null, comparisons };
};

// ---------- the credits ----------
// The end theme the season shares (introprint.creditsCandidates), compared with the
// nearest three episodes the way the intro is; then the picture's last word on WHEN
// (blackdetect, later only), and whether a SCENE follows them: sound after the end
// theme for at least SCENE_MIN_S that no other episode has. Up next then does not
// count down over it.
//   -> { start, end, scene?, snapped? } or null
const SCENE_MIN_S = 15;
const CREDITS_LONE_MIN_S = 25;
// Is the episode in `b` a copy of the one in `a`? By their heads when this analysis
// read them (introprint.sameRecording), else by the tails: a copy shares the whole
// four minutes, an episode at most its credits. (In one library two different
// episodes shared at most 110 s of a head, 65 s of a tail, 38 % of the sound side by
// side.)
const SAME_TAIL_S = 200;
const copyOf = (cache, a, b, tailA, tailB) => {
  const ha = (cache.get(a) || {}).head;
  const hb = (cache.get(b) || {}).head;
  if (ha && hb) return introprint.sameRecording(ha, hb);
  return introprint.sameRecording(tailA, tailB, SAME_TAIL_S);
};
const analyzeCredits = async (ctx, cache, { threads = 2 } = {}) => {
  const { show, season, ep, entry, duration } = ctx;
  const me = await tailOf(cache, entry.path, duration);
  if (!me.tail) return null;
  const others = [];
  for (const s of siblingsOf(show, season, ep, SIBLINGS + COPIES_SKIPPED)) {
    if (others.length >= SIBLINGS) break;
    const o = await tailOf(cache, s.entry.path, s.duration);
    if (o.tail && !copyOf(cache, entry.path, s.entry.path, me.tail, o.tail)) others.push(o.tail);
  }
  const r = await creditsFrom(me.tail, others, me.tailStart, duration);
  if (!r) return null;
  // the picture gets the last word on WHEN the credits begin: a card before
  // the end theme (earlier), else the cut to black that opens them (later)
  let start = r.start;
  let snapped = false;
  let card = false;
  const byCard = await refineCreditsByCard(entry.path, start, threads);
  if (byCard != null && byCard < start - 0.3 && byCard >= start - CARD_BACK_S) { start = byCard; card = true; }
  if (!card) {
    const byPicture = await refineCreditsByPicture(entry.path, start, duration, threads);
    if (byPicture != null && byPicture > start && byPicture < r.end - 5) { start = byPicture; snapped = true; }
  }
  return { ...r, start: round2(start), ...(snapped ? { snapped: true } : {}), ...(card ? { card: true } : {}) };
};
// Its last minutes could not be read (a short episode has no tail of its own: tailOf).
const tailUnread = async (ctx, cache) => ctx.duration > TAIL_S + 30 && !(await tailOf(cache, ctx.entry.path, ctx.duration)).tail;
// The decision alone (tools/intro-eval too): this tail against the others'.
// -> { start, end, scene? } in the file's clock, or null
const creditsFrom = async (tail, others, tailStart, duration) => {
  const lists = [];
  for (const o of others) {
    lists.push({ found: introprint.creditsCandidates(tail, o, { minS: INTRO_MIN_S, totalMinS: CREDITS_MIN_S }), trusted: false });
    await new Promise((r) => setImmediate(r));
  }
  const r = lists.length ? introprint.agree(lists, { minS: 1, loneMinS: CREDITS_LONE_MIN_S }) : null;
  if (!r) return null;
  const tailEnd = Math.min(duration, tailStart + TAIL_S);
  // (at the end theme's own loudness less 12 dB: a scene, not hiss)
  const scene = tailStart + r.end < tailEnd - SCENE_MIN_S && introprint.audibleAfter(tail, r.end, introprint.loudness(tail, r.start, r.end) - 12) >= SCENE_MIN_S;
  return { start: round2(tailStart + r.start), end: round2(tailStart + r.end), ...(scene ? { scene: true } : {}) };
};

// ---------- a recap, heard ----------
// Only the databases name recaps (one repeats in no other episode). A recap is the
// episodes before heard again: its clips are looked for in the last RECAP_BACK
// episodes' whole sound. Recaps are re-cut and talked over, so a 30-50 s one has
// only 2-6 s of its clips' own sound left; a cold open called a recap has none. So:
// two seconds heard = shown; nothing = never shown; the episodes before not on disk:
// trustRecap (strict) decides.
//   -> { recap: <the database's>, verdict, covered } | null
const RECAP_HEARD_S = 2;
const RECAP_BACK = 3;
const previousOf = (show, season, ep, max = 2) => {
  const all = [];
  for (const s of [...(show.seasons || [])].sort((a, b) => num(a.number) - num(b.number))) {
    for (const e of [...(s.episodes || [])].sort((a, b) => num(a.episode) - num(b.episode))) all.push({ s, e });
  }
  const at = all.findIndex((x) => x.e.id === ep.id);
  const out = [];
  for (let i = at - 1; i >= 0 && out.length < max; i--) {
    if (isVersion(season, ep, all[i].e)) continue; // (it has every second of this one)
    const entry = scanner.resolve(all[i].e.id);
    const meta = entry && metadata.getCached(entry.path);
    if (entry && meta && meta.duration) out.push({ ep: all[i].e, entry, duration: meta.duration });
  }
  return out;
};
// `shift`: how far their cut is from this file (dbShift): it is listened for where it
// will be shown.
const checkRecap = async (ctx, cache, head, theirs, shift = 0) => {
  if (!head || !theirs || !Number.isFinite(theirs.start) || !Number.isFinite(theirs.end) || theirs.end <= theirs.start) return null;
  const at = { start: theirs.start, end: theirs.end };
  const recap = movedBy(at, shift);
  const before = previousOf(ctx.show, ctx.season, ctx.ep, RECAP_BACK);
  const said = { recap: at, ...(shift ? { shift } : {}) };
  if (!before.length) return { ...said, verdict: "unverifiable", covered: 0 };
  // the nearest first: heard in it, the ones before it are not read (each a whole episode)
  const wholes = [];
  for (const b of before) {
    const whole = await wholeOf(cache, b.entry.path, b.duration);
    if (!whole) continue;
    wholes.unshift(whole);
    if (introprint.reheard(head, whole, recap.start, recap.end).covered >= RECAP_HEARD_S) break;
  }
  const verdict = recapVerdict(head, wholes, recap);
  if (verdict.verdict !== "heard") return { ...verdict, ...said };
  // and one episode that is NOT before it: what is heard there too is the
  // show's own (its intro, a logo), not a recap
  const controls = [];
  for (const s of siblingsOf(ctx.show, ctx.season, ctx.ep, 6)) {
    if (before.some((b) => b.ep.id === s.ep.id)) continue;
    const fp = await headOf(cache, s.entry.path, s.duration);
    if (fp && !introprint.sameRecording(head, fp)) controls.push(fp); // (a copy of this episode has its recap too)
    if (controls.length) break;
  }
  return { ...recapVerdict(head, wholes, recap, controls), ...said };
};
// The decision alone (tools/intro-eval too): `recap` in `head`, against the sound of
// the episodes before. -> { recap, verdict, covered }
const recapVerdict = (head, wholes, recap, controls = []) => {
  const at = { start: recap.start, end: recap.end };
  if (!wholes.length) return { recap: at, verdict: "unverifiable", covered: 0 };
  let covered = 0;
  for (const whole of wholes) {
    covered = Math.max(covered, introprint.reheard(head, whole, recap.start, recap.end).covered);
    if (covered >= RECAP_HEARD_S) break;
  }
  if (covered < RECAP_HEARD_S) return { recap: at, verdict: "not heard", covered: round2(covered) };
  // heard just as well in an episode that is not before it: the show's own
  // sound (the intro, a logo, a theme), not this episode's recap
  for (const c of controls) {
    if (introprint.reheard(head, c, recap.start, recap.end).covered >= covered * 0.5) return { recap: at, verdict: "not heard", covered: round2(covered), shared: true };
  }
  return { recap: at, verdict: "heard", covered: round2(covered) };
};

// The record's intro fields out of analyzeIntro's answer `a`: ours when there is one
// (and the show learns it), else what the sound says of the databases' (checkDbIntro).
const introFields = (ctx, a, db) => {
  const compared = (a.comparisons || []).length;
  const out = { intro: null, introSource: null, ...(compared ? { compared } : {}) };
  if (a.intro) {
    out.intro = { start: round2(a.intro.start), end: round2(a.intro.end) };
    out.introSource = "audio";
    if (a.intro.support) out.support = a.intro.support;
    if (a.intro.trusted) out.introTrusted = true;
    if (a.via === "siblings") learn(ctx, a.head, a.intro, a.intro.support >= 2 ? "confirmed" : "pair");
  } else if (db && db.intro) {
    const dbCheck = checkDbIntro(a.head, a.comparisons || [], db.intro);
    if (dbCheck) out.dbCheck = dbCheck;
  }
  return out;
};

// One episode, all of it: chapters first (the release's own answer, for what it
// names), then the audio for the rest. Returns the record's fields, or null when
// nothing at all could be read. `introOnly`: credits left for later.
const analyzeEpisode = async (ctx, cache, { urgent = false, introOnly = false, threads = 2 } = {}) => {
  const company = companyOf(ctx);
  const ch = fromChapters(await chaptersOf(ctx.entry.path), ctx.duration);
  let part = { intro: null, introSource: null };
  let readable = false;
  let unread = false; // an end of it that could not be read: not "nothing there"
  let head = null;
  let recapCheck = null;
  // what the databases have said about this episode by the time there is something to
  // hold it against (a download's answer comes while its sound is being read)
  const dbNow = () => (store.data[ctx.ep.id] || {}).db || null;
  let db = dbNow();
  if (ch.intro) {
    part = { intro: ch.intro, introSource: "chapters" };
    readable = true;
    // a show without a known intro learns it from the chapter (for the
    // episode that will come without chapters, or alone)
    if (!printsOf(ctx.show.id).some((t) => t.trust === "chapters")) {
      const head = await headOf(cache, ctx.entry.path, ctx.duration, Math.min(headLimit(ctx.duration), ch.intro.end + CHAPTER_MARGIN_S + 5));
      learn(ctx, head, ch.intro, "chapters", CHAPTER_MARGIN_S);
    }
  } else {
    const a = await analyzeIntro(ctx, cache, { urgent });
    readable = !!a.head;
    unread = !a.head;
    head = a.head;
    db = dbNow();
    part = introFields(ctx, a, db);
  }
  // a recap the databases name: is it the episode before, heard again?
  if (!urgent && db && db.recap) {
    if (!head) head = await headOf(cache, ctx.entry.path, ctx.duration);
    recapCheck = await checkRecap(ctx, cache, head, db.recap, dbShift({ intro: part.intro, db }));
  }
  let credits = null;
  let creditsSource = null;
  let creditsDue = false;
  if (ch.credits) { credits = ch.credits; creditsSource = "chapters"; readable = true; }
  else if (introOnly) creditsDue = true;
  else {
    credits = await analyzeCredits(ctx, cache, { threads });
    if (credits) { creditsSource = "audio"; readable = true; }
    else if (await tailUnread(ctx, cache)) unread = true;
    else readable = true;
  }
  if (!readable && !creditsDue) return null;
  return {
    ...part,
    credits,
    source: part.introSource || creditsSource || "audio",
    creditsSource,
    company,
    ...(unread ? { none: true } : {}),
    ...(recapCheck ? { recapCheck } : {}),
    ...(creditsDue ? { creditsDue: true } : {}),
    // (the recap of an urgent read is checked with its credits; no credits left to
    // measure: on the next pass)
    heard: urgent && !creditsDue && db ? { ...db, recap: null } : db,
  };
};
// An episode measured before whose databases have a new answer (dbChanged): that
// answer is held against the sound; what was measured stays. Null when the sound could
// not be read. `urgent`: the recap, up to three whole episodes to read, stays due.
const recheck = async (ctx, cache, have, { urgent = false } = {}) => {
  const { checkDue, tried, mtime, at, v, db, cv, ...rec } = have;
  let head = null;
  if (!rec.intro && db && db.intro) {
    const a = await analyzeIntro(ctx, cache, { urgent });
    head = a.head;
    if (!head) return null;
    for (const k of ["compared", "dbCheck"]) delete rec[k];
    Object.assign(rec, introFields(ctx, a, db));
    rec.source = rec.introSource || rec.creditsSource || "audio";
  }
  if (db && db.recap && !urgent) {
    head = head || (await headOf(cache, ctx.entry.path, ctx.duration));
    if (!head) return null;
    const chk = await checkRecap(ctx, cache, head, db.recap, dbShift({ intro: rec.intro, db }));
    if (chk) rec.recapCheck = chk;
  }
  return { ...rec, heard: urgent && db ? { ...db, recap: null } : db };
};

// Bump when the analysis itself changes, so every file is looked at again once.
const ANALYSIS_V = 4;
let running = false;
let held = false; // waiting for a place behind a viewer encode (cpuwork.js)
let again = false;
let urgentRunning = false;
// (waiting for its turn behind a viewer's encode is not being busy: the
// watchdog must go on judging the event loop through an evening's viewing)
const busy = () => (running && !held) || urgentRunning;

// Store one analysis. Re-read first: the database fill and the credits picture may
// have written this record while the analysis ran, and their answers ride along,
// never overwritten. `res.heard`: the databases' answer the analysis held against the
// sound; one that came later is still to be checked.
const write = (id, mtime, res) => {
  if (!sameFile(id, mtime)) return;
  const now = store.data[id];
  const same = now && now.mtime === mtime ? now : null;
  if (!res || (res.none && same && (same.intro || same.credits))) {
    // (an answer it already has stays; tried again after NONE_RETRY_MS too)
    store.data[id] = noneRecord(same, mtime) || { ...same, tried: Date.now() };
    store.save({ keys: [id] });
    return;
  }
  const { heard, ...fields } = res;
  const db = same && same.db;
  const rec = { mtime, at: Date.now(), v: ANALYSIS_V, ...fields, ...(same && same.cv ? { cv: same.cv } : {}) };
  store.data[id] = db ? { ...dbChanged({ ...rec, db: heard }, db), db } : rec;
  store.save({ keys: [id] });
};

// One analysis per episode at a time, whoever asked: { id -> promise }.
const inflight = new Map();
const once = (id, fn) => {
  if (inflight.has(id)) return inflight.get(id);
  const p = (async () => { try { return await fn(); } finally { inflight.delete(id); } })();
  inflight.set(id, p);
  return p;
};

// Analyse one episode now and store it. `mode`: "full", "intro" (credits left for
// later), "credits" (a record whose credits were left for later), "check" (a record the
// databases have said something new about: recheck). An urgent read has
// its own place: it does not wait for the background pass that happens to be reading
// the same episode at the lowest priority.
const runEpisode = (ctx, cache, { urgent = false, mode = "full", threads = 2 } = {}) =>
  once(urgent ? `urgent:${ctx.ep.id}` : ctx.ep.id, async () => {
    const have = store.data[ctx.ep.id];
    if (mode === "credits") {
      if (!have || have.mtime !== ctx.mtime || !have.creditsDue) return;
      const credits = await analyzeCredits(ctx, cache, { threads });
      // (and the recap the databases name, now there is time for it; not while others wait
      // to press Play: it reads whole episodes at the lowest priority, see pumpUrgent)
      const db = have.db || null;
      const recapDue = !!(db && db.recap);
      const recapCheck = recapDue && !cache.urgent ? await checkRecap(ctx, cache, await headOf(cache, ctx.entry.path, ctx.duration), db.recap, dbShift(have)) : null;
      const now = store.data[ctx.ep.id];
      if (!now || now.mtime !== ctx.mtime) return;
      const lost = !credits && (await tailUnread(ctx, cache));
      if (lost && !noteFailure(ctx.ep.id, cache)) return;
      const { creditsDue, ...rest } = now;
      store.data[ctx.ep.id] = { ...rest, ...(lost ? { none: true, at: Date.now() } : {}), credits: credits || null, creditsSource: credits ? "audio" : null, source: rest.introSource || (credits ? "audio" : rest.source || "audio"), ...(recapCheck ? { recapCheck } : {}), ...(recapDue && cache.urgent ? { checkDue: true } : {}) };
      store.save({ keys: [ctx.ep.id] });
      try { scoreSources(ctx, store.data[ctx.ep.id]); } catch {}
      return;
    }
    const res = mode === "check" ? await recheck(ctx, cache, have, { urgent }) : await analyzeEpisode(ctx, cache, { urgent, introOnly: mode === "intro", threads });
    if ((!res || res.none) && !noteFailure(ctx.ep.id, cache)) return;
    write(ctx.ep.id, ctx.mtime, res);
    try { scoreSources(ctx, store.data[ctx.ep.id]); } catch {}
  });

// ---------- the moment an episode needs it ----------
// Landed (a download finished, a scan found it): next in line for the background
// pass, still behind any viewer's encode (cpuwork.js), but ahead of the
// whole-library rounds.
const soon = new Set();
const SOON_MAX = 200;
const landed = (episodeId) => {
  if (!episodeId) return;
  soon.delete(episodeId);
  soon.add(episodeId);
  while (soon.size > SOON_MAX) soon.delete(soon.values().next().value);
  if (config.ffmpegAvailable) setImmediate(run);
};
// Background episodes run side by side, as many as cpuwork lets intro detection have
// (background.introSlots), each its own helper process at the lowest priority
// (introprint-pool.js).
let waitingGate = 0;
let activeJobs = 0;
const gateIntro = async (label) => {
  waitingGate++;
  held = activeJobs === 0;
  try {
    return await cpuwork.background.gate("intro", { label });
  } finally {
    waitingGate--;
    activeJobs++;
    held = false;
  }
};
const releaseIntro = (place) => {
  activeJobs--;
  if (activeJobs === 0 && waitingGate > 0) held = true;
  try { place.release(); } catch {}
};
const slots = () => { try { return Math.max(1, cpuwork.background.introSlots()); } catch { return 1; } };
const sideBySide = async (items, fn) => {
  let i = 0;
  const lane = async () => { while (i < items.length) { const it = items[i++]; await fn(it); } };
  await Promise.all(Array.from({ length: Math.min(slots(), items.length) }, lane));
};
const modeFor = (have, mtime) => {
  if (!have || have.mtime !== mtime || have.v !== ANALYSIS_V || have.none) return "full";
  return have.creditsDue ? "credits" : have.checkDue || recapMoved(have) ? "check" : "full";
};
const label = (ctx) => `${ctx.show.title} S${ctx.season.number}E${ctx.ep.episode}`;
const serveSoon = async () => {
  while (soon.size) {
    const ids = [...soon];
    soon.clear();
    const ctxs = [];
    for (const id of ids) {
      if (inflight.has(id)) continue;
      const ctx = await contextOf(id);
      if (ctx && analysisDue(store.data[id], ctx.mtime)) ctxs.push(ctx);
    }
    const cache = new Map();
    await sideBySide(ctxs, async (ctx) => {
      const place = await gateIntro(label(ctx));
      try {
        await runEpisode(ctx, cache, { mode: modeFor(store.data[ctx.ep.id], ctx.mtime) });
      } catch (e) {
        console.warn(`[intro] ${label(ctx)}: ${e && e.message ? e.message : e}`);
      } finally {
        releaseIntro(place);
      }
    });
  }
};

// Urgent (somebody pressed Play on an episode with no answer measured on it): at
// once, not behind the viewers, but bounded: one episode at a time, a short queue,
// its ffmpeg at the lowest priority on one thread, the intro first and stored the
// moment it is known, then the credits. What is read at the background's priority (a
// recap's whole episodes, an analysis the season pass has begun) may take an evening
// beside a viewer's encoder: the queue does not wait for it, or the next person's intro
// would. The player asks again while the answer says `pending`.
const urgentQ = [];
const URGENT_MAX = 4;
const URGENT_RETRY_MS = 30 * 60 * 1000; // one urgent try per file per half hour
const urgentTried = new Map(); // id -> { mtime, at }
const pumpUrgent = async () => {
  if (urgentRunning) return;
  urgentRunning = true;
  try {
    while (urgentQ.length) {
      const id = urgentQ[0];
      try {
        const ctx = await contextOf(id);
        if (ctx) {
          const cache = new Map();
          cache.urgent = true; // (its reads go to the front of the helpers' queue)
          const have = store.data[id];
          const label = `${ctx.show.title} S${ctx.season.number}E${ctx.ep.episode}`;
          const started = Date.now();
          const mode = modeFor(have, ctx.mtime);
          if (analysisDue(have, ctx.mtime) && mode !== "credits") {
            await runEpisode(ctx, cache, { urgent: true, mode: mode === "check" ? "check" : "intro", threads: 1 });
            const r = store.data[id];
            // (not "[intro] <episode>: …" — that shape is a failure to the healer, lib/healer-checks/logs.js)
            console.log(`[intro] read on Play — ${label} — ${r && r.intro ? `intro ${r.intro.start}–${r.intro.end} (${r.introSource})` : "no intro"} in ${Date.now() - started} ms`);
          }
          if (!inflight.has(id)) await runEpisode(ctx, cache, { mode: "credits", threads: 1 });
          if ((store.data[id] || {}).checkDue) landed(id);
        }
      } catch (e) {
        console.warn(`[intro] urgent ${id}: ${e && e.message ? e.message : e}`);
      } finally {
        urgentQ.shift();
      }
    }
  } finally {
    urgentRunning = false;
  }
};
// Called by the player's question (/api/intro/auto/:id). True while an
// answer for this episode is being worked out (the player asks again).
const request = (episodeId) => {
  if (!config.ffmpegAvailable || !episodeId) return false;
  if (inflight.has(`urgent:${episodeId}`) || urgentQ.includes(episodeId)) return true;
  const inHand = () => inflight.has(episodeId) || soon.has(episodeId); // (the background's)
  const entry = scanner.resolve(episodeId);
  if (!entry) return false;
  const mtime = mtimeOf(entry.path);
  const have = store.data[episodeId];
  if (!analysisDue(have, mtime)) return false;
  // (our own intro stands whatever the databases say now: the rest is for the background)
  if (have && have.intro && modeFor(have, mtime) === "check") return inHand();
  const tried = urgentTried.get(episodeId);
  // (tried already: still worth asking again while the background has it in hand)
  if (tried && tried.mtime === mtime && Date.now() - tried.at < URGENT_RETRY_MS) return inHand();
  if (urgentQ.length >= URGENT_MAX) return inHand();
  urgentTried.set(episodeId, { mtime, at: Date.now() });
  if (urgentTried.size > 500) urgentTried.delete(urgentTried.keys().next().value);
  urgentQ.push(episodeId);
  setImmediate(pumpUrgent);
  return true;
};

// ---------- the season pass ----------
const pass = async () => {
  let done = 0;
  const seen = new Set();
  // Shows with an episode that has NEVER been analysed go first: a download that just
  // landed is not queued behind a whole library being re-read for a new ANALYSIS_V.
  const shows = [];
  for (const show of scanner.index.shows) {
    let fresh = false;
    const eps = [];
    for (const season of show.seasons || []) {
      for (const ep of season.episodes || []) {
        if (scanner.resolve(ep.id)) seen.add(ep.id);
        eps.push({ season, ep });
        const have = store.data[ep.id];
        if (!have || !have.source || !have.v && !have.intro && !have.credits && have.source !== "audio" && have.source !== "chapters") fresh = true;
      }
    }
    if (eps.length) shows.push({ show, eps, fresh });
  }
  shows.sort((a, b) => (b.fresh ? 1 : 0) - (a.fresh ? 1 : 0));
  const isDue = (ctx) => { const have = store.data[ctx.ep.id]; return analysisDue(have, ctx.mtime) || wasAlone(have, ctx); };
  for (const { show, eps } of shows) {
    await serveSoon();
    const due = [];
    for (const { season, ep } of eps) {
      const entry = scanner.resolve(ep.id);
      if (!entry) continue;
      const ctx = { show, season, ep, entry, mtime: mtimeOf(entry.path) };
      if (inflight.has(ep.id) || !isDue(ctx)) continue;
      const meta = metadata.getCached(entry.path);
      if (!meta || !meta.duration) continue; // enrichment hasn't reached it yet
      due.push({ ...ctx, duration: meta.duration });
    }
    // Background work (cpuwork.js): each episode waits for its place, and its reads run
    // at the lowest priority. An episode already being read is let finish.
    const cache = new Map(); // a show's fingerprints are only useful within it
    await sideBySide(due, async (ctx) => {
      if (soon.size) await serveSoon(); // (one that just landed does not wait for a show of a thousand)
      if (!sameFile(ctx.ep.id, ctx.mtime) || !isDue(ctx)) return; // (read, or replaced, since the list was made)
      const place = await gateIntro(label(ctx));
      try {
        const have = store.data[ctx.ep.id];
        await runEpisode(ctx, cache, { mode: have && wasAlone(have, ctx) ? "full" : modeFor(have, ctx.mtime) });
        done++;
      } catch (e) {
        console.warn(`[intro] ${label(ctx)}: ${e && e.message ? e.message : e}`);
      } finally {
        releaseIntro(place);
      }
    });
  }
  // entries for episodes that left the library go with them, but never while a library
  // folder cannot be read, or the walk found nothing in it (an unplugged drive leaves an
  // empty folder behind, on Linux): every episode on it is "gone", and their timestamps
  // took hours to work out
  const pruned = [];
  let rootAway = config.LIBRARIES.shows.some((dir) => (scanner.rootFolders(dir) || [dir]).length === 0);
  try { rootAway = rootAway || require("../lib/libroots").missing().length > 0; } catch {}
  for (const id of rootAway ? [] : Object.keys(store.data)) {
    if (!seen.has(id) && !scanner.resolve(id)) { delete store.data[id]; pruned.push(id); }
  }
  if (pruned.length) store.save({ keys: pruned });
  if (done) console.log(`[intro] analyzed ${done} episode(s) for intros and credits`);
};
// ---------- the picture's pass (creditscv.js) ----------
// Every library episode gets its tail looked at once per file (and again when CV_V
// changes). Background work like the audio pass; should a viewer encode start while
// the decode runs, it is STOPPED (Windows cannot pause another process) and the
// episode tried again on a later pass. A result is only stored when the decode ran
// to the end.
const CV_V = 1;
const cvDue = (have, mtime, now = Date.now()) => {
  if (!have || have.mtime !== mtime || !have.cv || have.cv.v !== CV_V) return true;
  return !!have.cv.failed && now - (have.cv.at || 0) > NONE_RETRY_MS;
};
let cvAborts = 0;
const pictureOf = async (file, duration, label) => {
  const ref = { stop: null, aborted: false };
  const stop = () => { ref.aborted = true; if (ref.stop) ref.stop(); };
  held = true;
  const place = await cpuwork.background.gate("credits", { label, onShed: stop });
  held = false;
  const watch = setInterval(() => { if (cpuwork.viewer.busy()) stop(); }, 1000);
  watch.unref?.();
  try {
    if (cpuwork.viewer.busy()) return { aborted: true };
    const res = await creditscv.detectApart(file, duration, {
      ffmpeg: config.FFMPEG,
      threads: Math.min(2, cpuwork.background.threads()),
      onChild: (child, stopIt) => { ref.stop = stopIt; place.attach(child); if (ref.aborted) stop(); },
    });
    if (ref.aborted) return { aborted: true };
    // a decode that did not run to the end by itself (an unreadable tail, a
    // time-out): no answer — noted, and tried again after NONE_RETRY_MS
    if (res && res.incomplete) return { failed: true };
    return { res };
  } finally {
    clearInterval(watch);
    place.release();
  }
};
const cvRecord = (res, now = Date.now(), failed = false) => res
  ? { v: CV_V, at: now, start: res.start, confidence: res.confidence, length: res.length }
  : { v: CV_V, at: now, start: null, confidence: 0, ...(failed ? { failed: true } : {}) };
const cvPass = async () => {
  const todo = [];
  for (const show of scanner.index.shows) {
    for (const season of show.seasons || []) {
      for (const ep of season.episodes || []) {
        const entry = scanner.resolve(ep.id);
        if (!entry) continue;
        const mtime = mtimeOf(entry.path);
        const have = store.data[ep.id];
        if (!cvDue(have, mtime)) continue;
        // a chapter titled "Credits" is the answer already (chooseCredits); one titled
        // "Intro" says nothing about the credits
        if (have && have.mtime === mtime && have.credits && (have.creditsSource || have.source) === "chapters") continue;
        const meta = metadata.getCached(entry.path);
        if (!meta || !meta.duration) continue;
        // episodes nobody has a credits time for go first
        const known = have && have.mtime === mtime && (have.credits || (have.db && have.db.credits));
        todo.push({ show, season, ep, entry, mtime, duration: meta.duration, known: !!known });
      }
    }
  }
  todo.sort((a, b) => (a.known ? 1 : 0) - (b.known ? 1 : 0));
  let done = 0;
  for (const t of todo) {
    await serveSoon(); // an episode that just landed does not wait for the whole library's picture
    const label = `${t.show.title} S${t.season.number}E${t.ep.episode} (credits picture)`;
    if (!sameFile(t.ep.id, t.mtime)) continue; // (replaced or gone since the list was made: next pass)
    let out;
    try {
      out = await pictureOf(t.entry.path, t.duration, label);
    } catch (e) {
      console.warn(`[intro] ${t.show.title} S${t.season.number}E${t.ep.episode}: ${e && e.message ? e.message : e}`);
      continue;
    }
    if (out.aborted) { cvAborts++; continue; } // a viewer came: next pass
    if (!sameFile(t.ep.id, t.mtime) || (out.failed && away(t.ep.id))) continue;
    // re-read: the audio pass or the database fill may have written meanwhile
    const now = store.data[t.ep.id];
    const base = now && now.mtime === t.mtime ? now : { mtime: t.mtime, at: Date.now(), intro: null, credits: null, source: null };
    // (a failed read never replaces an answer this file already has)
    if (out.failed && base.cv && base.cv.v === CV_V && base.cv.start != null) continue;
    store.data[t.ep.id] = { ...base, cv: cvRecord(out.res || null, Date.now(), !!out.failed) };
    store.save({ keys: [t.ep.id] });
    done++;
    await new Promise((r) => setImmediate(r));
  }
  if (done) console.log(`[intro] looked at the credits picture of ${done} episode(s)`);
};

// ---------- which credits time the player gets ----------
//   chapters  a chapter the release titled "Credits": always first
//   picture   creditscv.js on this very file, with a confidence
//   audio     the end theme this episode shares with its season
//   database  SkipDB / TheIntroDB, crowd-sourced, for this runtime
// The picture is measured to the half second on THIS file: when it agrees with
// another source (within AGREE_S) its time is used, and when it is sure (CV_SURE) it
// beats one that disagrees (an end theme that starts under the last scene, a
// timestamp from another cut). Unconfirmed and uncontradicted, it is used from
// CV_ALONE.
const CV_SURE = 0.6;
const CV_ALONE = 0.5;
const CV_AGREE_MIN = 0.3;
const AGREE_S = 8;
const chooseCredits = (r, trust = {}) => {
  if (!r) return null;
  // (a database that has been right here first; one that has been WRONG
  // here — another cut, Avatar's credits 45-90 s late — not at all)
  const tc = trustedSource(trust, r.db && r.db.each, "credits");
  const wrongHere = (name) => { const t = trust[`${name}:credits`]; return !!t && t.n >= TRUST_MIN && t.ok / t.n < 0.5; };
  const named = String((r.db && r.db.source) || "").split("+").filter(Boolean);
  const dbc = tc
    ? { start: tc.said.start, end: Number.isFinite(tc.said.end) ? tc.said.end : null, source: tc.name }
    : r.db && r.db.credits && Number.isFinite(r.db.credits.start) && !(named.length && named.every(wrongHere))
      ? { start: r.db.credits.start, end: Number.isFinite(r.db.credits.end) ? r.db.credits.end : null, source: r.db.source || "database" }
      : null;
  // (where the credits came from: creditsSource since analysis 3, source before)
  const ownSource = r.creditsSource || r.source || "audio";
  const own = r.credits && Number.isFinite(r.credits.start)
    ? { start: r.credits.start, end: Number.isFinite(r.credits.end) ? r.credits.end : null, source: ownSource, ...(r.credits.scene ? { scene: true } : {}) }
    : null;
  if (own && ownSource === "chapters") return own;
  const cv = r.cv && Number.isFinite(r.cv.start) ? r.cv : null;
  const others = [own, dbc].filter(Boolean);
  if (cv) {
    const near = others.find((o) => Math.abs(o.start - cv.start) <= AGREE_S);
    if (near && cv.confidence >= CV_AGREE_MIN) return { start: cv.start, end: near.end, source: `picture+${near.source}`, ...(near.scene ? { scene: true } : {}) };
    if (cv.confidence >= CV_SURE) return { start: cv.start, end: null, source: "picture" };
    if (!others.length && cv.confidence >= CV_ALONE) return { start: cv.start, end: null, source: "picture" };
  }
  return own || dbc || null;
};

// ---------- which database to trust, per show ----------
// Every episode whose intro (or credits) we measured ourselves, surely, scores each
// database that answered for it: right (start and end within TRUST_S of ours) or
// not. Kept per show beside its known intros. An episode we could not measure (a
// premiere whose intro is its own, a lone episode) then takes the answer of the
// database that has been right here.
const TRUST_S = 3;
const TRUST_MIN = 2; // episodes scored
const TRUST_RATE = 0.75;
const trustOf = (showId) => (prints.data[showId] && prints.data[showId].dbTrust) || {};
const scoreSources = (ctx, rec) => {
  const each = rec && rec.db && rec.db.each;
  if (!each || !ctx.show || !ctx.show.id) return;
  const sure = (x) => x && Number.isFinite(x.start);
  const own = {
    intro: sure(rec.intro) && (rec.introSource === "chapters" || (rec.support || 0) >= 2 || rec.introTrusted) ? rec.intro : null,
    credits: sure(rec.credits) && rec.creditsSource ? rec.credits : null,
  };
  const book = { ...(trustOf(ctx.show.id)) };
  let changed = false;
  for (const kind of ["intro", "credits"]) {
    if (!own[kind]) continue;
    for (const [src, said] of Object.entries(each)) {
      const x = said && said[kind];
      if (!sure(x)) continue;
      const key = `${src}:${kind}`;
      const ok = Math.abs(x.start - own[kind].start) <= TRUST_S && (kind === "credits" || !Number.isFinite(x.end) || !Number.isFinite(own[kind].end) || Math.abs(x.end - own[kind].end) <= TRUST_S);
      const seen = { ...(book[key] || { n: 0, ok: 0, eps: [] }) };
      if ((seen.eps || []).includes(ctx.ep.id)) continue; // (once per episode)
      seen.n++;
      if (ok) seen.ok++;
      seen.eps = [...(seen.eps || []), ctx.ep.id].slice(-50);
      book[key] = seen;
      changed = true;
    }
  }
  if (!changed) return;
  prints.data[ctx.show.id] = { ...(prints.data[ctx.show.id] || { prints: [] }), dbTrust: book };
  prints.save({ keys: [ctx.show.id] });
};
// The database that has been right in this show for `kind`, with its answer
// for this episode: { name, said, n, ok } or null.
const trustedSource = (trust, each, kind) => {
  let best = null;
  for (const [src, said] of Object.entries(each || {})) {
    const x = said && said[kind];
    if (!x || !Number.isFinite(x.start)) continue;
    const t = trust[`${src}:${kind}`];
    if (!t || t.n < TRUST_MIN || t.ok / t.n < TRUST_RATE) continue;
    if (!best || t.ok / t.n > best.ok / best.n || (t.ok / t.n === best.ok / best.n && t.n > best.n)) best = { name: src, said: x, n: t.n, ok: t.ok };
  }
  return best;
};

// ---------- which intro the player gets ----------
//   chapters / our own audio answer, when it is sure (two comparisons or a
//            known intro agreed, or an analysis older than 3);
//   our own lone answer (one comparison), unless the databases name another intro;
//   the databases' answer, when we have none, as heard in this file's sound
//            when it was checked (checkDbIntro); never when it was not heard
//            although there was something to compare with.
// -> { start, end, source } or null
const SAME_INTRO_S = 3;
const sameAs = (chk, x) => chk && chk.intro && x && Math.abs(chk.intro.start - x.start) < 0.05 && Math.abs(chk.intro.end - x.end) < 0.05;
const chooseIntro = (r, trust = {}) => {
  if (!r) return null;
  const db = r.db && r.db.intro && Number.isFinite(r.db.intro.start) && Number.isFinite(r.db.intro.end) && r.db.intro.end > r.db.intro.start ? r.db.intro : null;
  const own = r.intro && Number.isFinite(r.intro.start) && Number.isFinite(r.intro.end) ? r.intro : null;
  const ownSource = r.introSource || r.source || "audio";
  if (own) {
    const agrees = db && Math.abs(own.start - db.start) <= SAME_INTRO_S;
    const sure = ownSource === "chapters" || !(r.v >= 3) || (r.support || 0) >= 2 || !!r.introTrusted;
    // (as long as theirs, elsewhere: the same intro in another cut, and this file's is ours)
    if (sure || !db || agrees || dbShift(r)) return { start: own.start, end: own.end, source: agrees ? `${ownSource}+database` : ownSource };
    const t = trustedSource(trust, r.db.each, "intro");
    if (t && Number.isFinite(t.said.end) && Math.abs(t.said.start - own.start) <= SAME_INTRO_S) return { start: own.start, end: own.end, source: `${ownSource}+${t.name}` };
    return { start: db.start, end: db.end, source: "database (over a single comparison)" };
  }
  if (!db && !(r.db && r.db.each)) return null;
  const chk = db && sameAs(r.dbCheck, db) ? r.dbCheck : null;
  if (chk && chk.verdict === "heard" && chk.fixed) return { start: chk.fixed.start, end: chk.fixed.end, source: "database, heard here" };
  // a database that has been right in this show: its answer
  const t = trustedSource(trust, r.db && r.db.each, "intro");
  if (t && Number.isFinite(t.said.end) && t.said.end > t.said.start) return { start: t.said.start, end: t.said.end, source: `${t.name} (right on ${t.ok} of ${t.n} here)` };
  if (!db) return null;
  if (chk && chk.verdict === "not heard") return null;
  return { start: db.start, end: db.end, source: "database" };
};
// How far the databases' cut is from this file: our own (sure) intro minus theirs,
// when the two are plainly the same intro moved (same length within 4 s, at most 90
// s apart). 0 when there is nothing to tell.
const dbShift = (r) => {
  if (!r || !r.intro || !r.db || !r.db.intro) return 0;
  const own = r.intro;
  const db = r.db.intro;
  if (!Number.isFinite(db.start) || !Number.isFinite(db.end) || !Number.isFinite(own.start) || !Number.isFinite(own.end)) return 0;
  const d = own.start - db.start;
  if (Math.abs(d) <= SAME_INTRO_S || Math.abs(d) > 90) return 0;
  if (Math.abs((own.end - own.start) - (db.end - db.start)) > 4) return 0;
  return round2(d);
};
// (its recap was listened for at another place than it has by now: our intro, or theirs,
// came or changed since)
const recapMoved = (r) => !!(r.recapCheck && r.db && r.db.recap) && (r.recapCheck.shift || 0) !== dbShift(r);
const movedBy = (x, shift) => (x && shift ? { start: round2(x.start + shift), end: round2(x.end + shift) } : x || null);
// Which recap the player gets: heard in this file's sound (checkRecap), or, when it
// could not be checked, the strict rules (recaprules.js). -> { recap, source } or
// null
const chooseRecap = (r, episodeId, intro) => {
  const rc = r && r.db && r.db.recap;
  if (!rc || !Number.isFinite(rc.start) || !Number.isFinite(rc.end) || rc.end <= rc.start) return null;
  const at = locate(episodeId);
  const who = { season: at ? (at.ep.season != null ? at.ep.season : at.season.number) : null, episode: at ? at.ep.episode : null, intro };
  const chk = r.recapCheck && r.recapCheck.recap && Math.abs(r.recapCheck.recap.start - rc.start) < 0.05 && Math.abs(r.recapCheck.recap.end - rc.end) < 0.05 ? r.recapCheck : null;
  const here = movedBy(rc, dbShift(r)); // (our intro is this file's, their recap another cut's)
  if (!recaprules.plausibleRecap(here, who)) return null;
  if (chk && chk.verdict === "heard") return { recap: rc, source: "database, heard here" };
  if (chk && chk.verdict === "not heard") return null;
  return recaprules.trustRecap(here, { ...who, agreed: !!(r.db.agreed && r.db.agreed.recap) }) ? { recap: rc, source: "databases (both)" } : null;
};

// ---------- the databases' turn ----------
// Two cadences:
//   * after every scan, episodes the databases have NEVER been asked about,
//     bounded per pass, so a big new library is not a thousand requests at once;
//   * once a day (refreshFromDatabases, run by lib/daily.js), EVERY library
//     episode whose answer is over a day old, empty answers first: a brand-new
//     episode usually has no timestamps on air day and gains them later.
// A re-ask that reaches neither database keeps the answer already on file.
const DB_PER_PASS = 150;
const DB_FRESH_MS = 20 * 3600 * 1000; // under a day, so the daily round always finds yesterday's answers due

const dbRecord = (res) => ({ at: Date.now(), intro: res.intro, recap: res.recap, credits: res.credits, preview: res.preview, source: res.source, ...(res.agreed ? { agreed: res.agreed } : {}), ...(res.each ? { each: res.each } : {}) });
// A new database answer for an episode already analysed: an intro where we have none
// of our own, or a recap, is held against the sound (recheck) on the next pass. Our own
// intro is not measured again because somebody else named one.
const dbChanged = (rec, db) => {
  if (!rec || rec.v !== ANALYSIS_V || rec.none) return rec;
  const was = rec.db || {};
  const isNew = (kind) => !!db[kind] && JSON.stringify(was[kind] || null) !== JSON.stringify(db[kind]);
  return (!rec.intro && isNew("intro")) || isNew("recap") ? { ...rec, checkDue: true } : rec;
};

// Every library episode that can be asked about, with what's on file for it.
const askable = () => {
  const out = [];
  for (const show of scanner.index.shows) {
    if (!show.imdbId) continue;
    for (const season of show.seasons || []) {
      for (const ep of season.episodes || []) {
        const entry = scanner.resolve(ep.id);
        if (!entry) continue;
        const seasonNo = ep.season != null ? ep.season : season.number;
        if (!seasonNo || !ep.episode) continue;
        // (its length is not known yet: they would answer with any cut's times, and those
        // would stand for a day; asked once it is probed)
        if (config.ffmpegAvailable && !metadata.getCached(entry.path)) continue;
        const mtime = mtimeOf(entry.path);
        const rec = store.data[ep.id];
        const known = rec && rec.mtime === mtime ? rec : null; // a changed file starts over
        out.push({ show, ep, entry, seasonNo, mtime, known });
      }
    }
  }
  return out;
};

// Ask about one episode and put the answer on its record. `within`: a round's records
// may wait this long for the disk.
const askOne = async (skipsegments, { show, ep, entry, seasonNo, known }, { force = false, within } = {}) => {
  const meta = metadata.getCached(entry.path);
  const duration = (meta && meta.duration) || 0;
  const res = await skipsegments.lookup({ imdbId: show.imdbId, season: seasonNo, episode: ep.episode, duration }, { force, library: true, known: known && known.db });
  if (res.failed) return { reached: false };
  const db = dbRecord(res);
  // the record and the file as they are NOW: a round is hours long, the audio pass may
  // have written this record since, about another file even
  const now = scanner.resolve(ep.id);
  if (!now) return { reached: true, found: false, changed: false, db };
  const mtime = mtimeOf(now.path);
  const rec = store.data[ep.id];
  const mine = rec && rec.mtime === mtime ? rec : null;
  const before = mine && mine.db ? JSON.stringify({ ...mine.db, at: 0 }) : null;
  store.data[ep.id] = mine ? { ...dbChanged(mine, db), db } : { mtime, at: Date.now(), intro: null, credits: null, source: null, db };
  store.save({ keys: [ep.id], within });
  const changed = before !== JSON.stringify({ ...db, at: 0 });
  // (measured already: each database is marked against what we measured)
  if (changed) scoreSources({ show, ep }, store.data[ep.id]);
  return { reached: true, found: !!res.source, changed, db };
};
const ROUND_SAVE_MS = 60 * 1000;

const fillFromDatabases = async () => {
  const skipsegments = require("./skipsegments");
  if (!skipsegments.enabled()) return;
  try { require("./identity").ensureStamped(); } catch {}
  let asked = 0;
  let found = 0;
  for (const t of askable()) {
    if (asked >= DB_PER_PASS) break;
    if (t.known && t.known.db) continue; // on file: the daily round re-asks it
    if (soon.size && config.ffmpegAvailable) await serveSoon(); // (150 polite questions are minutes)
    asked++;
    const r = await askOne(skipsegments, t, { within: ROUND_SAVE_MS });
    if (r.found) found++;
    await new Promise((r) => setImmediate(r));
  }
  if (asked) {
    console.log(`[intro] asked the public databases about ${asked} new episode(s), ${found} had timestamps`);
  }
};

const refreshFromDatabases = async () => {
  const skipsegments = require("./skipsegments");
  if (!skipsegments.enabled()) return "off (skipDatabases: false)";
  try { require("./identity").ensureStamped(); } catch {}
  const now = Date.now();
  const noAnswer = (t) => !(t.known && t.known.db && t.known.db.source);
  const due = askable()
    .filter((t) => !(t.known && t.known.db) || now - (t.known.db.at || 0) >= DB_FRESH_MS)
    .sort((x, y) => (noAnswer(y) - noAnswer(x)) || ((x.known && x.known.db && x.known.db.at) || 0) - ((y.known && y.known.db && y.known.db.at) || 0));
  let asked = 0, found = 0, changed = 0, unreached = 0, inARow = 0;
  for (const t of due) {
    const r = await askOne(skipsegments, t, { force: true, within: ROUND_SAVE_MS });
    asked++;
    if (!r.reached) {
      // the databases, or our own line, are down: stop rather than walk the rest of the
      // library failing (hours, the backup waiting behind them) and call the day done. The
      // hourly retry (lib/daily.js) goes on from here.
      unreached++;
      if (++inARow >= 10) throw new Error("the skip databases are unreachable");
      continue;
    }
    inARow = 0;
    if (r.found) found++;
    if (r.changed) changed++;
    await new Promise((r) => setImmediate(r));
  }
  const streamed = await skipsegments.refreshRecent();
  return { library: { asked, withTimestamps: found, changed, unreached }, streamed };
};

// One episode, right now: called the moment a download lands (media/downloads.js),
// so its intro / recap / credits are on file before anyone presses Play. Playback
// never triggers a request for a library episode: the player reads this record
// (/api/intro/auto/:id).
const fillEpisode = async (episodeId) => {
  const skipsegments = require("./skipsegments");
  if (!skipsegments.enabled()) return null;
  try { require("./identity").ensureStamped(); } catch {}
  for (const show of scanner.index.shows) {
    for (const season of show.seasons || []) {
      const ep = (season.episodes || []).find((e) => e.id === episodeId);
      if (!ep) continue;
      if (!show.imdbId) return null;
      const entry = scanner.resolve(ep.id);
      if (!entry) return null;
      const seasonNo = ep.season != null ? ep.season : season.number;
      if (!seasonNo || !ep.episode) return null;
      const r = await askOne(skipsegments, { show, ep, entry, seasonNo, known: store.data[ep.id] });
      if (!r.reached) return null; // unreachable: the next scan's fill asks again
      if (r.found) console.log(`[intro] ${show.title} S${seasonNo}E${ep.episode}: timestamps on file from ${r.db.source}`);
      return r.db;
    }
  }
  return null;
};

const run = async () => {
  if (running) { again = true; return; }
  running = true;
  mtimeMemo = new Map();
  try {
    do {
      again = false;
      mtimeMemo = new Map(); // (each time round reads the disk afresh)
      // the audio pass needs ffmpeg; the databases need only the internet
      if (config.ffmpegAvailable) { await serveSoon(); await pass(); }
      await fillFromDatabases();
      // the picture last: the heaviest of the three, and the databases'
      // answers decide which episodes it looks at first
      if (config.ffmpegAvailable) await cvPass();
    } while (again);
  } catch (e) {
    console.warn("[intro] pass failed:", e && e.message ? e.message : e);
  } finally {
    running = false;
    mtimeMemo = null;
  }
};

// What the player asks for: the automatic answer for one episode, or nulls. The
// file's own detection first; the databases under it, segment by segment (and recap
// / preview, which only they can know). `sources` says where each came from.
const get = (episodeId) => {
  let r = store.data[episodeId];
  if (!r) return { intro: null, credits: null, recap: null, preview: null, source: null };
  // Measured on a file that has since changed: the old intro and credits are another
  // file's; only the databases' answers, which are by identity, still hold. The file
  // is read again (request() below, or the next pass).
  if (r.mtime) {
    const entry = scanner.resolve(episodeId);
    const now = entry ? mtimeOf(entry.path) : 0;
    if (now && now !== r.mtime) r = { db: r.db };
  }
  const db = r.db || {};
  const at = locate(episodeId);
  const trust = at && at.show ? trustOf(at.show.id) : {};
  const introPick = chooseIntro(r, trust);
  const intro = introPick ? { start: introPick.start, end: introPick.end } : null;
  const pick = chooseCredits(r, trust);
  const credits = pick ? { start: pick.start, end: pick.end || null, ...(pick.scene ? { scene: true } : {}) } : null;
  // The databases' times are for SOME cut: when our own intro and theirs are
  // the same intro at another place, their recap and preview move with it.
  const shift = dbShift(r);
  const recapPick = chooseRecap(r, episodeId, intro);
  return {
    intro,
    credits,
    recap: recapPick ? movedBy(recapPick.recap, shift) : null,
    preview: movedBy(db.preview, shift),
    source: r.intro || r.credits ? r.source || null : db.source || r.source || (pick ? pick.source : null),
    sources: {
      intro: introPick ? introPick.source : null,
      credits: pick ? pick.source : null,
      recap: recapPick ? recapPick.source : db.recap ? `not shown (${recapPick === null && r.recapCheck ? r.recapCheck.verdict : "not trusted"})` : null,
      ...(shift ? { shifted: shift } : {}),
    },
  };
};

// Where one episode's end credits start (seconds), or null: what get() answers for
// `credits.start`, without its walk over the whole library (the show is named by the
// caller). Continue Watching asks it per card (media/continuerow.js).
const creditsStart = (episodeId, showId) => {
  let r = store.data[episodeId];
  if (!r) return null;
  if (r.mtime) {
    const entry = scanner.resolve(episodeId);
    const now = entry ? mtimeOf(entry.path) : 0;
    if (now && now !== r.mtime) r = { db: r.db };
  }
  const pick = chooseCredits(r, showId ? trustOf(showId) : {});
  return pick && Number.isFinite(pick.start) ? pick.start : null;
};

// (a probe pass that found nothing new has nothing for this pass either: the
// scan that preceded it already asked for one, below)
scanner.events.on("enriched", (info) => {
  if (!scanner.enrichedChanged(info)) return;
  // episodes nobody has looked at yet are next in line, even while a whole-library
  // round (the credits picture) is under way
  try {
    for (const show of scanner.index.shows || []) {
      for (const season of show.seasons || []) {
        for (const ep of season.episodes || []) if (!store.data[ep.id] && scanner.resolve(ep.id) && soon.size < SOON_MAX) soon.add(ep.id);
      }
    }
  } catch {}
  setTimeout(run, 5000);
});
// Without ffmpeg there is no enrichment (and so no "enriched"), and the database
// fill still has work to do, so a scan wakes it too. Debounced: scans come in
// bursts.
let scanKick = null;
scanner.events.on("scanned", () => {
  clearTimeout(scanKick);
  scanKick = setTimeout(run, 30000);
  scanKick.unref?.();
});

// For the admin's analytics: how much of the library the detector has covered, and
// how much it found. The denominator is every library episode; "analyzed" is every
// one it has looked at, found or not.
const coverage = () => {
  let episodes = 0;
  const ids = new Set();
  for (const s of scanner.index.shows || []) {
    for (const season of s.seasons || []) {
      for (const ep of season.episodes || []) { episodes++; ids.add(ep.id); }
    }
  }
  let analyzed = 0, intro = 0, credits = 0, chapters = 0, fromDb = 0, recaps = 0, picture = 0;
  for (const [id, r] of Object.entries(store.data)) {
    if (!ids.has(id)) continue;
    analyzed++;
    const db = r.db || {};
    if (r.intro || db.intro) intro++;
    if (chooseCredits(r)) credits++;
    if (r.cv && r.cv.start != null) picture++;
    if (r.source === "chapters") chapters++;
    if ((!r.intro && db.intro) || (!r.credits && db.credits)) fromDb++;
    if (db.recap) recaps++;
  }
  let known = 0;
  for (const v of Object.values(prints.data)) known += (v && Array.isArray(v.prints) ? v.prints.length : 0);
  return { episodes, analyzed, intro, credits, chapters, fromDb, recaps, picture, knownIntros: known };
};

// A file replaced under the same library id (media/replace.js): measured afresh.
const forget = (episodeId) => {
  if (!episodeId || !store.data[episodeId]) return false;
  delete store.data[episodeId];
  store.save({ keys: [episodeId] });
  return true;
};

// Files Aurora moved to another drive (old path -> { was, now }: the dates there and here): what
// was measured of them is still so. (An episode keeps its id.)
const moved = (files) => {
  const keys = [];
  for (const [old, f] of files) {
    const id = scanner.idForPath(old);
    if (!id || !store.data[id] || store.data[id].mtime !== Math.floor(f.was)) continue;
    store.data[id].mtime = Math.floor(f.now);
    keys.push(id);
  }
  if (keys.length) store.save({ keys });
};

module.exports = { run, get, creditsStart, forget, moved, coverage, busy, fillEpisode, refreshFromDatabases, request, landed, _internals: { comparisonOf, matchesOf, copyOf, cardFrames, refineCreditsByCard, findCard, refineCreditsByPicture, scoreSources, trustedSource, trustOf, creditsFrom, recapVerdict, CREDITS_MIN_S, chooseIntro, chooseRecap, dbShift, checkDbIntro, checkRecap, analyzeCredits, dbChanged, previousOf, mergePrints, sliceFor, orderSiblings, RANK, HEAD_FIRST_S, analyzeIntro, analyzeEpisode, siblingsOf, knownIntros, learn, introFrom, write, runEpisode, contextOf, pumpUrgent, urgentQ, soon, store, prints, headLimit, INTRO_MIN_S, INTRO_LONE_MIN_S, INTRO_MAX_S, PRINT_MARGIN_S, fromChapters, parseBlackdetect, snapToBlack, ANALYSIS_V, analysisDue, noneRecord, NONE_RETRY_MS, mtimeOf, chooseCredits, cvDue, cvRecord, CV_V, CV_SURE, CV_ALONE, AGREE_S, cvAborts: () => cvAborts, mtimeMemoFor: (fn) => { mtimeMemo = new Map(); try { return fn(); } finally { mtimeMemo = null; } } } };
