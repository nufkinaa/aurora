// Library scanner: walks the configured media folders and builds the
// in-memory index the whole app serves from.
//
// Two phases:
//   1. scan()   - fast filesystem pass, no probing. Instant library.
//   2. enrich() - background ffprobe queue filling duration/resolution and
//                 embedded subtitle tracks, emitting "updated" when it lands.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { EventEmitter } = require("events");
const config = require("../config");
const metadata = require("./metadata");
const subnames = require("./subnames");
const subtrans = require("./subtrans");
const sublang = require("./sublang");
// (loaded with the scanner, as sublang is: its store is read once, at start —
// not in the middle of a scan)
const subaudio = require("./subaudio");
const online = require("./online");
const { canonGenres } = require("./recs/taxonomy");
const scanwalk = require("./scanwalk");
const idpins = require("./idpins");
const scanworkerLib = require("../lib/lazy")(require, "./scanworker");
const statsnap = require("../lib/statsnap");
const slices = require("../lib/slices");
const { nameKey } = require("../lib/util");

const events = new EventEmitter();

// The files whose size and date a walk keeps: what the index shows (videos,
// extras) and what the subtitle passes date (subtitles).
let statExts = null;
let statExtsOf = null;
const STAT_EXTS = () => {
  const key = `${config.VIDEO_EXTENSIONS}|${config.EXTRA_EXTENSIONS}|${config.SUBTITLE_EXTENSIONS}`;
  if (statExtsOf !== key) {
    statExts = new Set([...config.VIDEO_EXTENSIONS, ...config.EXTRA_EXTENSIONS, ...config.SUBTITLE_EXTENSIONS].map((e) => e.toLowerCase()));
    statExtsOf = key;
  }
  return statExts;
};

// id -> { path, kind } used by streaming/image endpoints. (`let`: a build
// fills NEW maps and puts them in place only when it finished — see build.)
let registry = new Map();

const index = {
  movies: [],
  shows: [],
  // when the library folders were last looked at (every scan moves it)
  scannedAt: null,
  // what the library HOLDS, as a number: moves only when a scan found something
  // different. Everything that keeps work built from the library keys it on this.
  version: 0,
  changedAt: null, // when the version last moved
  enriched: false,
};

// An id is a pure function of (kind, path), and a scan asks for the same ones every
// ten minutes: remembered, so a rescan hashes only what is new. Bounded: forgotten
// wholesale.
const idMemo = new Map();
const ID_MEMO_MAX = 200000;
const makeId = (kind, relPath) => {
  const key = `${kind}|${relPath}`;
  let id = idMemo.get(key);
  if (id === undefined) {
    id = crypto.createHash("md5").update(key).digest("hex").slice(0, 12);
    if (idMemo.size >= ID_MEMO_MAX) idMemo.clear();
    idMemo.set(key, id);
  }
  return id;
};

// path.relative() normalises both sides on every call: 40 ms of a rebuild for 1,800
// files. A path made by path.join(root, …) begins with the root itself, so the rest
// is what is relative to it; anything else (other separators, another drive) goes
// through path.relative, remembered.
const relMemo = new Map();
const relTo = (from, to) => {
  if (to.length > from.length + 1 && to.startsWith(from) && to[from.length] === path.sep && !from.endsWith(path.sep)) {
    return to.slice(from.length + 1);
  }
  const k = `${from}\u0000${to}`;
  let r = relMemo.get(k);
  if (r === undefined) {
    r = path.relative(from, to);
    if (relMemo.size >= 200000) relMemo.clear();
    relMemo.set(k, r);
  }
  return r;
};

let byPath = new Map(); // absPath -> id (the downloads queue asks "what did my file become?")
// id -> path of the files that went by their whole path once. When the first of two copies
// goes, the other takes over the title's id, and whoever is watching it goes on (resolve).
const seconds = new Map();
// A replaced file keeps the id of the file it replaced (media/idpins.js):
// the pins in force for the build that is running, by normalised path.
let pinsNow = null;
const register = (kind, absPath, relPath) => {
  const pinned = kind === "video" && pinsNow && pinsNow.size ? pinsNow.get(idpins.norm(absPath)) : null;
  let id = pinned || makeId(kind, relPath);
  // The same path in two library folders (a film copied to the second disk, a film and a
  // show of one name): the first has the id, the others go by their whole path.
  const taken = registry.get(id);
  if (taken && taken.path !== absPath) {
    id = makeId(kind, absPath);
    if (kind === "video") seconds.set(id, absPath);
  }
  registry.set(id, { path: absPath, kind });
  byPath.set(absPath, id);
  return id;
};

// The library id a file on disk was indexed under, or null. Paths compare
// exactly, so callers pass the same absolute path the scanner walked.
const idForPath = (absPath) => byPath.get(absPath) || null;

// movie id -> the other video files in its folder, which are not indexed
// (absolute paths, as the last scan saw them). Only movies with more than one.
let siblingVideos = new Map();
const otherVideosOf = (movieId) => siblingVideos.get(movieId) || [];
// Those other files as playable items: movie id -> [what is the file's own], and a
// copy's id -> its movie's. findById puts the two together, so a second version of a
// film can be played like the first one.
let filmCopies = new Map();
let filmOfCopy = new Map();

// (One collator for every comparison: a.localeCompare(b, undefined, options)
// is defined as exactly this compare, minus setting the collator up per call.)
const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const naturalCompare = (a, b) => naturalCollator.compare(a, b);

// A multi-dub file's audio streams, for the player's audio menu — only when
// there is a choice to make (one track = nothing to list).
const { soundWords, measured } = require("./formats");
const audioTracksOf = (meta) => {
  const list = (meta && meta.audioStreams) || [];
  if (list.length < 2) return undefined;
  return list.map((a, i) => {
    const name = subnames.audioName(a, i);
    return {
      index: a.index != null ? a.index : i,
      // (a track without a tag whose title names its language: the players choose by this field)
      language: (!subnames.normLang(a.language) && name.lang) || a.language || null,
      title: a.title || null,
      codec: a.codec || null,
      channels: a.channels || 2,
      // what it carries beyond the codec's name: DTS-HD in "dts", Atmos (playpath.js)
      ...(a.profile ? { profile: a.profile } : {}),
      ...(a.atmos ? { atmos: true } : {}),
      // spoken over the film, or about it: never played in place of its own sound
      ...(name.side ? { side: true } : {}),
      ...(name.region ? { region: name.region } : {}),
      // "Dolby Atmos 5.1", for the menus: two tracks in one language differ by this
      sound: soundWords(a),
      // the menu's name for it, the same on the site and the TV
      // ("English", "English · Commentary"; "Track 2" only when the file says nothing)
      label: name.label,
      ...(name.lang ? { lang: name.lang } : {}),
    };
  });
};

// ---------- name parsing ----------

const LANGUAGE_NAMES = {
  eng: "English",
  en: "English",
  heb: "Hebrew",
  he: "Hebrew",
  iw: "Hebrew",
  spa: "Spanish",
  es: "Spanish",
  fre: "French",
  fra: "French",
  fr: "French",
  ger: "German",
  deu: "German",
  de: "German",
  ita: "Italian",
  it: "Italian",
  por: "Portuguese",
  pt: "Portuguese",
  rus: "Russian",
  ru: "Russian",
  ara: "Arabic",
  ar: "Arabic",
  jpn: "Japanese",
  ja: "Japanese",
  kor: "Korean",
  ko: "Korean",
  chi: "Chinese",
  zho: "Chinese",
  zh: "Chinese",
  dut: "Dutch",
  nld: "Dutch",
  nl: "Dutch",
  pol: "Polish",
  pl: "Polish",
  tur: "Turkish",
  tr: "Turkish",
  hin: "Hindi",
  hi: "Hindi",
};

// (every other tag or name subnames.js knows, too: "cat", "Catalan", "nob")
const languageName = (code) =>
  code ? LANGUAGE_NAMES[code.toLowerCase()] || (require("./subnames").normLang(code) || {}).name || null : null;

// (without its brackets, a year still to come is part of the title: "Blade Runner 2049")
const extractYear = (name) => {
  const m = name.match(/\(((?:19|20)\d{2})\)/);
  if (m) return parseInt(m[1], 10);
  const next = new Date().getFullYear() + 1;
  // (a title may be a year: "1923", "1917 2019", "Wonder Woman 1984 2020", "2001 A Space Odyssey 1968")
  const rest = name.replace(/^\s*(?:19|20)\d{2}(?=\s*$|.*\b(?:19|20)\d{2}\b)|\b(?:19|20)\d{2}(?=[\s._]+(?:19|20)\d{2}\b)/, "");
  return (rest.match(/\b(?:19|20)\d{2}\b/g) || []).map(Number).find((y) => y <= next) || null;
};

// (a Mac writes "é" as an e and an accent: composed here, as every catalogue has it)
const cleanTitle = (name) =>
  name.normalize("NFC")
    .replace(/\((19|20)\d{2}\)/g, "")
    .replace(/\s+/g, " ")
    .trim();

// "Show S01E02", "Show (1x11)", "Show 1x11", "Show Season 1 Episode 2", "Episode 2", "E02"
const PICTURE_SIZE = /(?<!\d)\d{3,4}x\d{3,4}(?!\d)/gi; // ("1920x1080" is no season 20)
const IN_WORDS = /(?<![^\s._-])(?:(?:season|\u05e2\u05d5\u05e0\u05d4)[\s._-]*(\d{1,4})(?!\d).*?[\s._-])?(?:(?:ep(?:isode)?|\u05e4\u05e8\u05e7)[\s._-]*|e(?=\d\d))(\d{1,4})(?!\d)/i;
const parseEpisode = (fileName) => {
  const base = path.basename(fileName, path.extname(fileName)).replace(PICTURE_SIZE, "");
  const m =
    base.match(/S(\d{1,4})[\s._-]*E(\d{1,4})/i) ||
    base.match(/\(?(\d{1,2})x(\d{1,3})\)?/) ||
    base.match(IN_WORDS);
  return { season: m && m[1] ? parseInt(m[1], 10) : null, episode: m ? parseInt(m[2], 10) : null };
};

// "Ted - Just Say Yes (1x1)", "Ted S01E01 Just Say Yes": the show's own name in front is
// not part of the episode's. Only before a dash or the numbers: an episode of House may be
// called "House Arrest".
let ownName = { of: null, re: null }; // (made once for a show, not for each of its episodes)
const ownNameRe = (showTitle) => {
  if (ownName.of === showTitle) return ownName.re;
  const show = showTitle.split(/[\s._]+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, "\\$&")).join("[\\s._]+");
  ownName = { of: showTitle, re: new RegExp(`^${show}(?:[\\s._]*\\(\\d{4}\\))?[\\s._]*(?=[-\u2013\u2014]|\\(?\\d{1,2}x\\d|S\\d{1,2}[\\s._-]*E\\d)`, "i") };
  return ownName.re;
};
const cleanEpisodeTitle = (fileName, showTitle = "") => {
  const base = path.basename(fileName, path.extname(fileName));
  const cleaned = base
    .replace(ownNameRe(showTitle), "")
    .replace(/S\d{1,2}[\s._-]*E\d{1,3}/gi, "")
    .replace(/\(?\d{1,2}x\d{1,3}\)?/g, "")
    .replace(/[\s._-]+/g, " ")
    .trim();
  return /^\(\d\)$/.test(cleaned) ? "" : cleaned; // ("S01E02 (2)": a second copy's mark, no name)
};

// The name as cleanEpisodeTitle knows it: "S21E1071", "S2019E01" with fewer digits, words as numbers.
const shortNumbers = (fileName) => {
  const name = fileName.normalize("NFC").replace(PICTURE_SIZE, "");
  return /S\d{1,4}[\s._-]*E\d|\dx\d/i.test(name) ? name.replace(/(S\d{1,2})\d*([\s._-]*E\d{1,3})\d*/i, "$1$2") : name.replace(IN_WORDS, "S1E1");
};

const seasonFromFolder = (relDir) => {
  const m = relDir.match(/(?:season|\u05e2\u05d5\u05e0\u05d4|(?<![^\\/\s._-])s(?=\d))[\s._-]*(\d{1,4})/i);
  if (m) return parseInt(m[1], 10);
  return /(^|[\\/])specials$/i.test(relDir) ? 0 : null;
};

// ---------- folder helpers ----------

// The build does not read the disk: media/scanwalk.js reads every listing, and the
// size and date of every video, extra and subtitle, first (in a worker thread for
// the ten-minute rescan, media/scanworker.js). `building` is the snapshot being
// built from; its listings are handed out again and again (a season's folder is
// asked for once per EPISODE), so nobody may change the array they are given.
// Outside a build the disk is asked and nothing is remembered.
let building = null; // { snap, lists: Map<dir, entries>, names: Map<dir, mediaNames> }
const readDir = (dir) => {
  if (isDownRoot(dir)) return [];
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => scanwalk.visible(e.name));
  } catch {
    return [];
  }
};
// An entry of a snapshot listing, shaped like the fs.Dirent the code below reads.
class SnapEntry {
  constructor(name, kind) { this.name = name; this.kind = kind; }
  isFile() { return this.kind === scanwalk.FILE; }
  isDirectory() { return this.kind === scanwalk.DIR; }
}
const listDir = (dir) => {
  if (!building) return readDir(dir);
  let hit = building.lists.get(dir);
  if (!hit) {
    const raw = building.snap.dirs[dir];
    hit = raw ? raw.map(([name, kind]) => new SnapEntry(name, kind)) : readDir(dir);
    building.lists.set(dir, hit);
  }
  return hit;
};

// What a snapshot knows of a path: { size, mtimeMs }, null (its folder was read and
// it is not there, or it could not be looked at), or undefined (the walk did not
// look: ask the disk).
const snapLookup = (snap) => (p) => {
  const f = snap.files[p];
  if (f) return { size: f[0], mtimeMs: f[1] };
  const list = snap.dirs[path.dirname(p)];
  if (!list) return undefined;
  const name = path.basename(p);
  const entry = list.find((e) => e[0] === name);
  if (!entry) return null;
  // listed, but of a kind the walk does not date (a cover, a folder — or,
  // for a walk on the main thread, a subtitle: those are dated when asked)
  const dated = snap.exts ? snap.exts.includes(path.extname(name).toLowerCase()) : STAT_EXTS().has(path.extname(name).toLowerCase());
  return entry[1] === scanwalk.FILE && dated ? null : undefined;
};

const statSafe = (p) => {
  if (building) {
    const hit = building.lookup(p);
    if (hit !== undefined) return hit;
  }
  if (isDownRoot(p)) return null;
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
};

const hasExt = (file, exts) => exts.includes(path.extname(file).toLowerCase());

const findCover = (dir) => {
  const pictures = listDir(dir).filter((e) => e.isFile() && hasExt(e.name, config.IMAGE_EXTENSIONS));
  const named = (re) => pictures.find((e) => re.test(e.name));
  // ("Film (2001)-poster.jpg" is one too. What is no poster hides the one that is looked up.)
  const any = named(/^(cover|poster|folder)\./i) || named(/^(?!season).*-(cover|poster|folder)\./i) ||
    pictures.find((e) => !/(?:^|-)(?:fanart|backdrop|background|banner|landscape|(?:clear)?logo|clearart|disc(?:art)?)\d*\./i.test(e.name));
  return any ? any.name : null;
};

// ---------- external subtitles ----------

const subtitleBelongsTo = (subBase, videoBase) => {
  if (subBase === videoBase) return true;
  return (
    subBase.startsWith(videoBase) &&
    /[^a-z0-9]/i.test(subBase.charAt(videoBase.length))
  );
};

const wordsOf = (s) => s.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
// The words a subtitle's name adds to the video's: a film's own words name no language ("The English
// Patient.Hebrew.srt", "Parasite.2019.KOREAN.1080p.Hebrew.srt", "Ice Age (2002).srt"). A name that does
// not begin as the film's does is all its own: "2_English.srt" beside The English Patient, "3_Korean.srt"
// beside that Parasite, "French.forced.srt" beside French Kiss.
const wordsAdded = (base, videoBase) => {
  const words = wordsOf(base);
  const own = wordsOf(videoBase);
  if (words[0] !== own[0] || (own.length > 1 && words[1] !== own[1] && languageName(words[0]))) return words;
  return words.filter((w) => {
    const i = own.indexOf(w);
    if (i >= 0) own.splice(i, 1);
    return i < 0;
  });
};
const KNOWN_LANGUAGE_WORDS = new Set(Object.values(LANGUAGE_NAMES).map((n) => n.toLowerCase()));
const TRACK_WORDS = new Set(["sdh", "cc", "hi", "forced", "default", "full"]);
// What a subtitle's file name says of it: { label, lang (null: it names none), sdh, forced }
const sidecarName = (subFile, videoFile) => {
  const base = path.basename(subFile, path.extname(subFile));
  const videoBase = path.basename(videoFile, path.extname(videoFile));
  const plain = { label: "Subtitles", lang: null, sdh: false, forced: false };
  if (base === videoBase) return plain;
  // the Hebrew track Aurora translated (media/subai.js): one name everywhere
  if (subtrans.isAiFile(subFile)) return { ...plain, label: subtrans.AI_LABEL, lang: "he" };

  const suffix = base.startsWith(videoBase) ? base.slice(videoBase.length).replace(/^[ ._\-()[\]]+/, "") : "";
  const added = wordsAdded(base, videoBase);
  const words = added.filter((w) => !TRACK_WORDS.has(w));
  // ("en.hi" and "SDH.eng.HI" are for the hard of hearing; "hi" alone is Hindi)
  const forced = added.includes("forced");
  const sdh = added.includes("sdh") || added.includes("cc") || (added.includes("hi") && words.length > 0);
  const known = words.find((w) => KNOWN_LANGUAGE_WORDS.has(w));
  const name = languageName(known || (words.length ? words.join(" ") : added.includes("hi") ? "hi" : null));
  if (!name) return { label: suffix || base, lang: null, sdh, forced };
  // "<video>.Hebrew 2.srt": a numbered track of one language. Several alternatives per
  // language are normal (a downloaded title keeps every track the stream offered), so
  // the number has to survive into the label.
  const n = /^[A-Za-z]{2,}[ ._-]*(\d{1,2})$/.exec(suffix);
  const flags = [forced && "Forced", sdh && "SDH"].filter(Boolean);
  return { label: n ? `${name} ${n[1]}` : flags.length ? `${name} (${flags.join(", ")})` : name, lang: subnames.normLang(name).code, sdh, forced };
};

// The subtitle and video files of a folder with their names less the ending. A season's folder is
// asked for once per episode: worked out once per build.
const mediaNames = (dir) => {
  const kept = building && building.names.get(dir);
  if (kept) return kept;
  const made = { subs: [], videos: [] };
  for (const e of listDir(dir)) {
    if (!e.isFile()) continue;
    const ext = path.extname(e.name);
    const low = ext.toLowerCase();
    const into = config.SUBTITLE_EXTENSIONS.includes(low) ? made.subs : config.VIDEO_EXTENSIONS.includes(low) ? made.videos : null;
    if (into) into.push({ name: e.name, base: path.basename(e.name, ext) });
  }
  if (building) building.names.set(dir, made);
  return made;
};

// Find subtitle files for a video. Subs named after a different video in the folder
// are excluded; a folder-wide fallback applies only to single-video folders
// (movies), and not to what is numbered as another episode. extraDirs contribute
// name-matched subs only.
const findSubtitleFiles = (dir, videoFile, extraDirs = []) => {
  const found = [];
  const seen = new Set();
  const videoBase = path.basename(videoFile, path.extname(videoFile));

  const collect = (folder, matchedOnly) => {
    const { subs, videos } = mediaNames(folder);
    if (!subs.length) return;
    // ("Dune (2).Hebrew.srt" begins with "Dune" too, and is the second copy's)
    const longer = videos.filter((v) => v.base.length > videoBase.length && subtitleBelongsTo(v.base, videoBase));
    let result = subs.filter((f) => subtitleBelongsTo(f.base, videoBase) && !longer.some((v) => subtitleBelongsTo(f.base, v.base)));
    if (!result.length && !matchedOnly && !videos.some((v) => v.name !== videoFile && !isPiece(v.name))) {
      const own = parseEpisode(videoFile);
      result = subs.filter((f) => {
        const its = parseEpisode(f.name);
        return own.episode === null || its.episode === null || (its.episode === own.episode && its.season === own.season);
      });
    }
    result.sort((a, b) => (a.base === videoBase ? 0 : 1) - (b.base === videoBase ? 0 : 1) || naturalCompare(a.name, b.name));
    for (const f of result) {
      const abs = path.join(folder, f.name);
      if (!seen.has(abs)) {
        seen.add(abs);
        found.push({ dir: folder, file: f.name });
      }
    }
  };

  collect(dir, false);
  for (const extra of extraDirs) collect(extra, true);
  return found;
};

// An embedded stream's name, language code and flags (media/subnames.js); for a
// stream the file left untagged, the language media/sublang.js read off its text.
const embeddedSubtitleTrack = (stream, detected) => subnames.subtitleName(stream, detected, stream.index);

// Two different tracks can arrive with the same name (a sidecar called "English"
// beside an embedded English stream). Both stay, and later collisions get numbered,
// or the menu has two identical entries.
const uniqueLabels = (tracks) => subnames.uniqueLabels(tracks);

// The name a sidecar takes when it is downloaded to a viewer's machine. Desktop
// players only pick a sidecar up when it has the video's base name, which a
// folder-wide sub ("2_English.srt") does not: those are renamed on the way out.
const subtitleDownloadName = (videoAbs, subAbs) => {
  const videoFile = path.basename(videoAbs);
  const subFile = path.basename(subAbs);
  const videoBase = path.basename(videoFile, path.extname(videoFile));
  if (
    subtitleBelongsTo(path.basename(subFile, path.extname(subFile)), videoBase)
  ) {
    return subFile;
  }
  const label = sidecarName(subFile, videoFile).label.replace(
    /[\\/:*?"<>|]/g,
    "_",
  );
  return `${videoBase}.${label}${path.extname(subFile)}`;
};

// videoId: the id the video was REGISTERED under, its own or that of the file it
// replaced (media/idpins.js). The tracks' addresses carry it: the path's own id
// would name one the registry does not hold.
const buildSubtitleTracks = (videoAbs, videoRel, videoFile, dir, extraDirs, videoId = makeId("video", videoRel)) => {
  const tracks = [];
  const sidecarPaths = new Map(); // track -> its file

  for (const sub of findSubtitleFiles(dir, videoFile, extraDirs)) {
    const subAbs = path.join(sub.dir, sub.file);
    const subId = register(
      "subtitle",
      subAbs,
      relTo(config.ROOT, subAbs),
    );
    let { label, lang, sdh, forced } = sidecarName(sub.file, videoFile);
    const ai = subtrans.isAiFile(sub.file);
    if (!lang) {
      // a name that says no language ("Movie.srt", "2_Eng_track.srt" aside):
      // the text says it (media/sublang.js, read once in the background)
      const det = sublang.forFile(subAbs);
      if (det && det.lang) {
        const named = subnames.subtitleName({ language: det.lang, sdh: sdh || det.sdh, forced }, null);
        label = named.label;
        lang = named.lang;
        sdh = named.sdh;
      }
    }
    tracks.push({
      label,
      url: `/stream/subtitle/${subId}`,
      // A sidecar is a real file, so it can be handed to a browser as-is. The embedded
      // tracks below only exist as an ffmpeg extraction and carry no downloadUrl: that is
      // how the client knows what it can offer.
      downloadUrl: `/stream/download/${videoId}/sub/${subId}`,
      ...(lang ? { lang } : {}),
      ...(sdh ? { sdh: true } : {}),
      ...(forced ? { forced: true } : {}),
      ...(ai ? { ai: true } : {}),
    });
    sidecarPaths.set(tracks[tracks.length - 1], subAbs);
    const timing = timingOfSidecar(subAbs);
    if (timing) tracks[tracks.length - 1].timing = timing;
  }
  // A sidecar the background check could NOT line up with the video's own track (a
  // different cut, a wrong file: media/sublang.js) goes after the ones it could,
  // because the automatic pick is the first full track in the viewer's language
  // (lang.js bestTrackIndex). The translated Hebrew track (media/subai.js) goes
  // between the two. Stable: everything else keeps its order.
  const rank = (t) => (sublang.syncVerdict(sidecarPaths.get(t)) === "unmatched" ? 2 : t.ai ? 1 : 0);
  tracks.sort((a, b) => rank(a) - rank(b));

  const meta = metadata.getCached(videoAbs);
  if (meta) {
    const detected = sublang.forVideo(videoAbs, meta.mtime);
    for (const s of meta.subtitleStreams) {
      if (!s.text) continue;
      const named = embeddedSubtitleTrack(s, detected && detected[s.index]);
      const timing = timingOfEmbedded(videoAbs, s.index);
      tracks.push({
        label: named.label,
        url: `/stream/embedded/${videoId}/${s.index}`,
        embedded: true,
        ...(timing ? { timing } : {}),
        ...(named.lang ? { lang: named.lang } : {}),
        ...(named.forced ? { forced: true } : {}),
        ...(named.sdh ? { sdh: true } : {}),
        ...(named.commentary ? { commentary: true } : {}),
      });
    }
  }

  return starBest(uniqueLabels(tracks));
};

// ---------- which track matches THIS release (the menu's ★) ----------
// What is known about a track's timing against this file: from its audio
// (media/subaudio.js) or, for a sidecar, from the file's own text track
// (media/sublang.js).
//   -> { verdict: "in-time"|"moved"|"parts"|"unmatched"|"original", by, words, r? }
//      | undefined
const timingOfSidecar = (subAbs) => {
  let t = null;
  try { t = subaudio.timingOf({ kind: "file", path: subAbs }); } catch {}
  const v = sublang.syncVerdict(subAbs);
  const byTrack = v === "in-time" || v === "moved" || v === "unmatched" ? { verdict: v, by: "track" } : undefined;
  if (!t || t.verdict === "error") return byTrack;
  // the audio could not tell, but the video's own text track could: that
  // evidence stands (it is what the file is served with)
  if (t.verdict === "unmatched" && byTrack && byTrack.verdict !== "unmatched") return byTrack;
  return { verdict: t.verdict, by: "audio", words: t.words, ...(t.r != null ? { r: t.r } : {}), ...(t.source === "resync" ? { resync: true } : {}) };
};
const timingOfEmbedded = (videoAbs, index) => {
  let t = null;
  try { t = subaudio.timingOf({ kind: "emb", video: videoAbs, index }); } catch {}
  if (!t || t.verdict === "error") return undefined;
  return { verdict: t.verdict, by: "audio", words: t.words, ...(t.r != null ? { r: t.r } : {}), ...(t.cues != null ? { cues: t.cues } : {}), ...(t.source === "resync" ? { resync: true } : {}) };
};

// Within its language, how good a default a track is (the players' own rule,
// public/js/lang.js trackRank): 0 full, 1 SDH, 2 forced / signs / commentary.
const trackRankOf = (t) => {
  const l = String(t.label || "");
  if (t.forced === true || t.commentary === true || /forced|(?:^|[^a-z])signs?(?:[^a-z]|$)|songs|commentary/i.test(l)) return 2;
  if (t.sdh === true || /(?:^|[^a-z])(?:sdh|cc)(?:[^a-z]|$)|hearing|closed.?caption/i.test(l)) return 1;
  return 0;
};

// How well a track is known to match THIS release, as it is SERVED (lower is better).
//   0  a track inside the file, nothing found against it
//   1  in time as it is
//   2  in time after one offset / frame-rate correction
//   3  in time after a correction in parts (another cut, adapted)
//   null  no star: a sidecar nothing has checked, one that matched nothing, an
//         embedded track the audio found off
const matchClass = (t) => {
  const tm = t.timing;
  if (t.embedded) {
    if (!tm || tm.verdict === "original") return 0;
    if (tm.cues != null && tm.cues < 20) return null;
    if (tm.verdict === "in-time") return 0;
    if (tm.resync && tm.verdict === "moved") return 2;
    if (tm.resync && tm.verdict === "parts") return 3;
    return null;
  }
  if (!tm) return null;
  return { "in-time": 1, moved: 2, parts: 3 }[tm.verdict] ?? null;
};

// ONE ★ per language, on the track that matches this release, only where the
// evidence says so (matchClass): a track inside the file wins its language unless
// something was found wrong with it; else the sidecar that needed the least
// correction, the better match (r) first. Only the language's best KIND of track
// competes: a forced / signs track never wins the star. The players switch the ★
// track on for the viewer's language, unless one was picked by hand.
const STAR_WHY = "Matches this release";
const starBest = (tracks) => {
  const byLang = new Map();
  tracks.forEach((t, i) => {
    if (!t.lang) return;
    if (!byLang.has(t.lang)) byLang.set(t.lang, []);
    byLang.get(t.lang).push(i);
  });
  for (const idx of byLang.values()) {
    const rank = Math.min(...idx.map((i) => trackRankOf(tracks[i])));
    if (rank >= 2) continue;
    // a translated track (media/subai.js) has the ★ only where it is its
    // language's one full track: a person's translation is preferred
    const people = idx.some((i) => !tracks[i].ai && trackRankOf(tracks[i]) === rank);
    let best = null;
    for (const i of idx) {
      if (trackRankOf(tracks[i]) !== rank) continue;
      if (people && tracks[i].ai) continue;
      const k = matchClass(tracks[i]);
      if (k == null) continue;
      const r = (tracks[i].timing && tracks[i].timing.r) || 0;
      if (!best || k < best.k || (k === best.k && r > best.r)) best = { i, k, r };
    }
    if (best) Object.assign(tracks[best.i], { star: true, starWhy: STAR_WHY });
  }
  return tracks;
};

// Library files whose subtitles have not been checked against the audio yet
// (media/subaudio.js background): every sidecar, and the embedded text tracks in the
// household's languages (scored only, never moved without a Resync). Files with a
// Hebrew sidecar first. -> jobs for subaudio.enqueue
const AUDIO_SCORE_LANGS = new Set(["he", "en", "ru"]);
const audioSyncWork = () => {
  const jobs = [];
  const check = (item) => {
    const entry = registry.get(item.id);
    if (!entry || !entry.path) return;
    const subs = [];
    let hebrew = false;
    for (const t of item.subtitles || []) {
      if (!t.url) continue;
      if (t.embedded) {
        if (!AUDIO_SCORE_LANGS.has(t.lang) || trackRankOf(t) >= 2) continue;
        const m = /\/(\d+)$/.exec(t.url);
        if (m) subs.push({ kind: "emb", video: entry.path, index: Number(m[1]) });
        continue;
      }
      const sub = registry.get(t.url.split("/").pop());
      if (!sub || !sub.path) continue;
      subs.push({ kind: "file", path: sub.path });
      if (t.lang === "he") hebrew = true;
    }
    // (a file whose sidecars are all settled is not listened to for its
    // embedded tracks alone: those are only scored beside a sidecar)
    const todo = subs.filter((s) => subaudio._internals.needsWork(s, entry.path));
    if (todo.some((s) => s.kind === "file")) jobs.push({ video: entry.path, subs: todo, hebrew });
  };
  return { jobs, check };
};

// ---------- scan ----------

// A second download of a title already on disk is kept beside it as "<name>
// (2).mkv", "(3)"… Such a copy sorts AFTER the files without that mark, so it never
// takes the original's place: in a film's folder the first video is the film, and
// its library id and everyone's progress come from that file's path.
const COPY_MARK = / \((\d{1,2})\)$/;
const isCopyName = (fileName) => {
  const m = COPY_MARK.exec(path.basename(fileName, path.extname(fileName)));
  return !!m && Number(m[1]) >= 2;
};
// …and a piece of it ("Film-trailer.mkv", "sample.mkv") after both.
const PIECE = /(?:^|[\s._-])(?:sample|trailer)$/i;
const isPiece = (fileName) => PIECE.test(path.basename(fileName, path.extname(fileName)));
const lateness = (fileName) => (isPiece(fileName) ? 2 : isCopyName(fileName) ? 1 : 0);
const copyLastCompare = (a, b) => lateness(a) - lateness(b) || naturalCompare(a, b);

// What belongs to one FILE of a film (the rest belongs to the film).
const filmFile = (root, dir, videoFile) => {
  const videoAbs = path.join(dir, videoFile);
  const videoRel = relTo(root, videoAbs);
  const id = register("video", videoAbs, videoRel);
  const stat = statSafe(videoAbs);
  const meta = metadata.getCached(videoAbs);
  return {
    id,
    videoUrl: `/stream/video/${id}`,
    transcodeBase: `/stream/transcode/${id}`,
    downloadUrl: `/stream/download/${id}`,
    // Container matters independently of codec: iOS hardware-decodes HEVC
    // but cannot demux MKV at all — the client needs both to decide.
    container: path.extname(videoFile).slice(1).toLowerCase(),
    duration: meta ? meta.duration : 0,
    width: meta ? meta.width : 0,
    height: meta ? meta.height : 0,
    video: (meta && meta.video) || null,
    audio: (meta && meta.audioStreams && meta.audioStreams[0]) || null,
    audioTracks: audioTracksOf(meta),
    formats: measured(meta, videoFile),
    sizeBytes: stat ? stat.size : 0,
    addedAt: stat ? stat.mtimeMs : 0,
    subtitles: buildSubtitleTracks(videoAbs, videoRel, videoFile, dir, [], id),
  };
};

// Library folders that are inside another one ("D:\\Films", and in it "Series" for the shows):
// their titles are their own, they are none of the outer one.
const innerRoots = () => {
  const { isUnder } = require("../lib/libroots");
  const all = [...config.LIBRARIES.movies, ...config.LIBRARIES.shows];
  const inner = all.filter((r) => all.some((o) => idpins.norm(o) !== idpins.norm(r) && isUnder(r, [o]))).map(idpins.norm);
  return (dir) => inner.length > 0 && inner.includes(idpins.norm(dir));
};

// (both in steps, one title each: build() below)
const scanMovies = function* () {
  const movies = [];
  const inner = innerRoots();
  for (const root of config.LIBRARIES.movies) {
    for (const entry of listDir(root)) {
      if (!entry.isDirectory()) continue;
      if (!scanwalk.isTitle(entry.name)) continue; // skip hidden/staging folders
      const dir = path.join(root, entry.name);
      if (inner(dir)) continue;
      const videos = listDir(dir)
        .filter((e) => e.isFile() && hasExt(e.name, config.VIDEO_EXTENSIONS))
        .map((e) => e.name)
        .sort(copyLastCompare)
        .filter((name, i) => i === 0 || !isPiece(name)); // (a trailer or a sample is no version of the film)
      if (videos.length === 0) continue;

      const file = filmFile(root, dir, videos[0]);
      const id = file.id;
      // A second video in a movie's folder is no film of its own (the first one is the
      // film), but a version of it that can be chosen (media/versions.js), and another
      // copy for the admin (media/copies.js).
      const others = videos.slice(1).map((v) => filmFile(root, dir, v));
      if (others.length) {
        siblingVideos.set(id, videos.slice(1).map((v) => path.join(dir, v)));
        filmCopies.set(id, others);
        for (const o of others) filmOfCopy.set(o.id, id);
      }
      const cover = findCover(dir);
      const coverId = cover
        ? register(
            "image",
            path.join(dir, cover),
            relTo(root, path.join(dir, cover)),
          )
        : null;

      const title = cleanTitle(entry.name);
      const folderYear = extractYear(entry.name);
      const web = online.get("movie", title, folderYear);

      movies.push({
        id,
        type: "movie",
        title,
        year: folderYear || (web && web.year) || null,
        // The year above is the folder's own when it has one; otherwise it is whatever the
        // by-name metadata match said, a GUESS. Marked, so identity.js doesn't key on it.
        ...(!folderYear && web && web.year ? { yearGuessed: true } : {}),
        cover: coverId
          ? `/img/${coverId}`
          : web && web.poster
            ? `/img/meta/${web.poster}`
            : null,
        genres: canonGenres(web && web.genres, { rest: true }), // (kept answers of the catalogues name one genre three ways)
        synopsis: (web && web.synopsis) || "",
        rating: (web && web.rating) || null,
        certificate: (web && web.certificate) || null,
        backdrop: `/img/still/${id}`,
        ...file,
        // (their ids: a version added or gone is a change of the library)
        ...(others.length ? { copies: others.map((o) => o.id) } : {}),
      });
      yield;
    }
  }
  movies.sort((a, b) => naturalCompare(a.title, b.title));
  return movies;
};

const scanShows = function* () {
  const shows = [];
  const inner = innerRoots();
  for (const root of config.LIBRARIES.shows) {
    for (const entry of listDir(root)) {
      if (!entry.isDirectory()) continue;
      if (!scanwalk.isTitle(entry.name)) continue; // skip hidden/staging folders
      const showDir = path.join(root, entry.name);
      if (inner(showDir)) continue;
      const title = cleanTitle(entry.name);
      const episodes = [];
      const extras = [];

      const walk = (dir) => {
        for (const e of listDir(dir)) {
          const abs = path.join(dir, e.name);
          if (e.isDirectory()) {
            if (!inner(abs) && !/^samples?$/i.test(e.name)) walk(abs); // (a release's sample: no episode)
          } else if (hasExt(e.name, config.VIDEO_EXTENSIONS)) {
            const rel = relTo(root, abs);
            const id = register("video", abs, rel);
            const stat = statSafe(abs);
            const parsed = parseEpisode(e.name);
            const relDir = relTo(showDir, dir);
            const season =
              parsed.season !== null
                ? parsed.season
                : seasonFromFolder(relDir) ?? 1;
            const extraDirs = dir !== showDir ? [showDir] : [];
            const meta = metadata.getCached(abs);

            episodes.push({
              id,
              season,
              episode: parsed.episode,
              title: cleanEpisodeTitle(shortNumbers(e.name), title) || null,
              fileName: e.name,
              videoUrl: `/stream/video/${id}`,
              transcodeBase: `/stream/transcode/${id}`,
              downloadUrl: `/stream/download/${id}`,
              container: path.extname(e.name).slice(1).toLowerCase(),
              duration: meta ? meta.duration : 0,
              width: meta ? meta.width : 0,
              height: meta ? meta.height : 0,
              video: (meta && meta.video) || null,
              audio:
                meta && meta.audioStreams && meta.audioStreams[0]
                  ? meta.audioStreams[0]
                  : null,
              audioTracks: audioTracksOf(meta),
              formats: measured(meta, e.name),
              sizeBytes: stat ? stat.size : 0,
              addedAt: stat ? stat.mtimeMs : 0,
              subtitles: buildSubtitleTracks(abs, rel, e.name, dir, extraDirs, id),
            });
          } else if (hasExt(e.name, config.EXTRA_EXTENSIONS)) {
            const rel = relTo(root, abs);
            const id = register("extra", abs, rel);
            const stat = statSafe(abs);
            extras.push({
              name: e.name,
              sizeBytes: stat ? stat.size : 0,
              url: `/stream/download/${id}`,
            });
          }
        }
      };
      walk(showDir);

      if (episodes.length === 0 && extras.length === 0) continue;

      const inOrder = (a, b) => a.season - b.season || (a.episode || 0) - (b.episode || 0) || copyLastCompare(a.fileName, b.fileName);
      episodes.sort(inOrder);
      // Files without a number are counted, by their names: 1, 2… up to the first episode that
      // has one, and on from the last. (A "Behind the scenes" beside S01E01 is no episode 1.)
      const counted = {};
      for (const ep of episodes) {
        const c = (counted[ep.season] ||= { next: 1, first: Infinity, last: 0 });
        if (ep.episode !== null) { c.first = Math.min(c.first, ep.episode); c.last = Math.max(c.last, ep.episode); }
      }
      for (const ep of episodes) {
        const c = counted[ep.season];
        if (ep.episode === null) ep.episode = c.next < c.first ? c.next++ : ++c.last;
        // "Show S01E01.mp4" cleans to just the show name - not a real title
        if (!ep.title || ep.title.toLowerCase() === title.toLowerCase()) {
          ep.title = `Episode ${ep.episode}`;
        }
      }

      episodes.sort(inOrder);
      const seasons = [];
      for (const ep of episodes) {
        let s = seasons.find((x) => x.number === ep.season);
        if (!s) {
          s = { number: ep.season, episodes: [] };
          seasons.push(s);
        }
        s.episodes.push(ep);
      }
      seasons.sort((a, b) => a.number - b.number);

      const cover = findCover(showDir);
      const coverId = cover
        ? register(
            "image",
            path.join(showDir, cover),
            relTo(root, path.join(showDir, cover)),
          )
        : null;
      const showId = makeId("show", relTo(root, showDir));
      const web = online.get("show", title, extractYear(entry.name));

      shows.push({
        id: showId,
        type: "show",
        title,
        year: extractYear(entry.name) || (web && web.year) || null,
        // The year above is the folder's own when it has one; otherwise it is whatever the
        // by-name metadata match said, a GUESS. Marked, so identity.js doesn't key on it.
        ...(!extractYear(entry.name) && web && web.year ? { yearGuessed: true } : {}),
        cover: coverId
          ? `/img/${coverId}`
          : web && web.poster
            ? `/img/meta/${web.poster}`
            : null,
        genres: canonGenres(web && web.genres, { rest: true }),
        synopsis: (web && web.synopsis) || "",
        rating: (web && web.rating) || null,
        certificate: (web && web.certificate) || null,
        backdrop: episodes.length > 0 ? `/img/still/${episodes[0].id}` : null,
        episodeCount: episodes.length,
        seasons,
        extras: extras.sort((a, b) => naturalCompare(a.name, b.name)),
        addedAt: episodes.reduce((m, e) => Math.max(m, e.addedAt), 0),
        duration: 0,
      });
      yield;
    }
  }
  shows.sort((a, b) => naturalCompare(a.title, b.title));
  return mergeDuplicateShows(shows);
};

// Fold folders that are the same series into one library entry: downloads name
// theirs "<Title> (<Year>)", a library built by hand usually just "<Title>". This
// merges the INDEX only: no file is moved and no episode id changes, so watch
// progress survives. The entry with the most episodes keeps its id.
let mergedBefore = 0;
const mergeDuplicateShows = (shows) => {
  const key = (s) => `${nameKey(s.title)}|${s.year || ""}`;
  const byKey = new Map();
  for (const show of shows) {
    const k = key(show);
    const seen = byKey.get(k);
    if (!seen) {
      byKey.set(k, show);
      continue;
    }

    // Keep the bigger one; fold the smaller one's seasons into it.
    const [keep, extra] =
      seen.episodeCount >= show.episodeCount ? [seen, show] : [show, seen];
    for (const season of extra.seasons) {
      const target = keep.seasons.find((x) => x.number === season.number);
      if (target) {
        target.episodes = [...target.episodes, ...season.episodes].sort(
          (a, b) => (a.episode || 0) - (b.episode || 0),
        );
      } else {
        keep.seasons.push(season);
      }
    }
    keep.seasons.sort((a, b) => a.number - b.number);
    keep.extras = [...(keep.extras || []), ...(extra.extras || [])];
    keep.episodeCount = keep.seasons.reduce((n, s) => n + s.episodes.length, 0);
    keep.addedAt = Math.max(keep.addedAt || 0, extra.addedAt || 0);
    // Take anything the kept entry is missing from the other folder.
    for (const field of [
      "cover",
      "backdrop",
      "synopsis",
      "rating",
      "certificate",
    ]) {
      if (!keep[field] && extra[field]) keep[field] = extra[field];
    }
    if ((!keep.genres || !keep.genres.length) && extra.genres)
      keep.genres = extra.genres;
    byKey.set(k, keep);
  }
  const merged = [...byKey.values()];
  // (every build merges them again; said when their number changed)
  if (merged.length !== shows.length - mergedBefore) {
    mergedBefore = shows.length - merged.length;
    console.log(
      `[scan] merged ${shows.length - merged.length} duplicate show folder(s) into existing entries`,
    );
  }
  return merged.sort((a, b) => naturalCompare(a.title, b.title));
};

// ---------- scan: walk, then build ----------
// scanOf(paths) looks at the title folders of `paths` and builds, a few milliseconds
//              at a time: for whoever has just written or deleted something there.
// scan(paths)  the same in one go (0.6 s at 20,000 files, with everybody waiting).
//              Without paths it walks the whole library here: for the tests, and
//              when the worker fails.
// scanAsync()  walks in a worker thread (media/scanworker.js), then builds a few
//              milliseconds at a time.
//              Concurrent calls share one run (and one more after it when they
//              came late).
// An UNCHANGED rescan keeps the index arrays and `index.version` (at least once an
// hour it builds anyway, and throws an identical result away). `scannedAt` moves on
// every scan. "scanned" carries { changed }.
const FULL_WALK_EVERY = 6; // every sixth worker walk re-reads every file's date (scanwalk.js)
const REBUILD_MS = 60 * 60 * 1000;
let lastSnap = null;
let built = { inputs: null, hash: null, at: 0 };
const storeRevs = () => {
  let s = `${metadata._store.rev}`;
  try { s += `|${sublang.rev()}`; } catch {}
  try { s += `|${subaudio.rev()}`; } catch {}
  try { s += `|${online.rev()}`; } catch {}
  try { s += `|${idpins.rev()}`; } catch {}
  return s;
};
// A library folder on a network drive that is not answering (lib/drives) is not
// walked (a walk into a hung NFS mount never comes back). What the last walk saw there,
// and in a folder the drive failed on this time, is kept: its titles stay listed,
// nothing is dropped as "deleted".
const drivesLib = require("../lib/lazy")(require, "../lib/drives");
const isDownRoot = (dir) => { try { return drivesLib().isDown(dir); } catch { return false; } };
const upRoots = (list) => (list || []).filter((d) => !isDownRoot(d));
const downRoots = () => [...config.LIBRARIES.movies, ...config.LIBRARIES.shows].filter(isDownRoot);
const keepUnread = (snap) => {
  const down = [...downRoots(), ...(snap.unread || [])];
  if (!down.length) return snap;
  for (const d of down) {
    if (lastSnap) scanwalk.keep(lastSnap, snap, d);
    if (!snap.dirs[d]) snap.dirs[d] = [];
  }
  return scanwalk.finish(snap);
};
const walkOpts = (skipUnchanged) => ({
  movies: upRoots(config.LIBRARIES.movies),
  shows: upRoots(config.LIBRARIES.shows),
  statExts: [...STAT_EXTS()],
  skipUnchanged,
});
// The build: the index from a snapshot, no filesystem call (statsnap: the subtitle
// passes' dates come from it too). -> { movies, shows, hash, put }
// It goes a title at a time (lib/slices.js) and fills id maps of its own, which stand
// in for the live ones only while a step runs: a request between two steps, or after a
// build that threw, finds the last good listing and its ids. put() puts the new ones in
// place.
const build = (snap) => {
  const lookup = snapLookup(snap);
  const own = { registry: new Map(), byPath: new Map(), siblingVideos: new Map(), filmCopies: new Map(), filmOfCopy: new Map() };
  const work = { snap, lists: new Map(), names: new Map(), lookup };
  let pins;
  try { pins = idpins.active(lookup); } catch { pins = null; }
  const put = () => { ({ registry, byPath, siblingVideos, filmCopies, filmOfCopy } = own); };
  const steps = (function* () {
    const movies = yield* scanMovies();
    const shows = yield* scanShows();
    const hash = crypto.createHash("sha1");
    for (const list of [movies, shows]) {
      hash.update("|");
      for (const item of list) { hash.update(JSON.stringify(item)); yield; }
    }
    return { movies, shows, hash: hash.digest("base64"), put };
  })();
  const by = (gen, ms) => {
    const was = { registry, byPath, siblingVideos, filmCopies, filmOfCopy };
    put();
    building = work;
    pinsNow = pins;
    try {
      return statsnap.within(lookup, () => slices.step(gen, ms));
    } finally {
      ({ registry, byPath, siblingVideos, filmCopies, filmOfCopy } = was);
      building = null;
      pinsNow = null;
    }
  };
  return { now: () => by(steps, Infinity).value, slowly: () => slices.slowly(steps, { by }) };
};

let syncScans = 0; // a sync scan that lands while a worker walk is out makes that walk stale
const inputsOf = (snap) => `${snap.hash}|${storeRevs()}`;
const mustBuild = (inputs) => inputs !== built.inputs || Date.now() - built.at > REBUILD_MS || !index.scannedAt;
const apply = (snap) => { const inputs = inputsOf(snap); return use(snap, inputs, build(snap).now()); };
// next: what build() made of it, or null (nothing it is built from moved)
let uses = 0;
const use = (snap, inputs, next) => {
  const now = Date.now();
  uses++;
  let changed = false;
  if (next) {
    next.put();
    if (next.hash !== built.hash || !index.scannedAt) {
      const before = { movies: index.movies, shows: index.shows };
      index.movies = next.movies;
      index.shows = next.shows;
      index.version++;
      if (index.scannedAt) events.emit("swapped", before, index); // (media/gonetitles.js)
      index.changedAt = now;
      built.hash = next.hash;
      changed = true;
    }
    built.inputs = inputs;
    built.at = now;
    scanStats.builds++;
  } else scanStats.skipped++;
  snap.devs = { ...(lastSnap && lastSnap.devs), ...snap.devs };
  lastSnap = snap;
  index.scannedAt = now;
  scanStats.last = { at: now, changed, calls: snap.calls, reused: snap.reused, hash: snap.hash };
  if (!snap.saved) {
    saveWalk(snap);
    if (changed) { try { pruneProbes(snap); } catch {} }
  }
  firstResolve();
  events.emit("scanned", { changed, version: index.version });
  return index;
};
const scanStats = { builds: 0, skipped: 0, async: 0, last: null, probesPruned: 0 };

// The probe cache (metadata-cache.json) keeps an entry for every file ever probed.
// After a scan that changed the library, entries for files inside a library folder
// that the library does not hold are dropped, never while a library folder cannot be
// read: an unplugged drive is not a deleted film.
const pruneProbes = (snap) => {
  let libroots;
  try { libroots = require("../lib/libroots"); } catch { return 0; }
  const dirs = [...config.LIBRARIES.movies, ...config.LIBRARIES.shows];
  if (!dirs.length) return 0;
  // a library folder the walk found empty may be an unplugged drive: nothing goes
  if (!snap || dirs.some((d) => !(snap.dirs[d] && snap.dirs[d].length))) return 0;
  const keep = new Set(byPath.keys());
  for (const list of siblingVideos.values()) for (const p of list) keep.add(p);
  const data = metadata._store.data;
  let n = 0;
  for (const p of Object.keys(data)) {
    if (keep.has(p) || !libroots.isUnder(p, dirs)) continue;
    delete data[p];
    n++;
  }
  if (n) { metadata._store.save(); scanStats.probesPruned += n; }
  return n;
};

// The last walk with these titles' folders read anew; null: a whole walk is needed
const patchedSteps = function* (paths) {
  const folders = [].concat(paths || []).filter((f) => f && !isDownRoot(f));
  const snap = folders.length && lastSnap && lastSnap.sums ? yield* scanwalk.patchSteps(lastSnap, { ...walkOpts(false), folders }) : null;
  return snap ? keepUnread(snap) : null;
};
// What was just read is newer than a walk that is out: that one is made once more
const overtake = () => { syncScans++; if (asyncRun) asyncAgain = asyncWalk = true; };
const scan = (paths) => {
  overtake();
  return apply(slices.finish(patchedSteps(paths)) || keepUnread(scanwalk.walk(walkOpts(false))));
};

// scan(paths) read and built a few ms at a time, one after the other. What else is applied
// meanwhile knows nothing of these folders, so they are read again on top of it.
let ofs = Promise.resolve();
const scanOf = (paths) => {
  const run = async () => {
    for (let i = 0; i < 3; i++) {
      const before = uses;
      const snap = await slices.slowly(patchedSteps(paths));
      if (!snap) break;
      if (uses !== before) continue;
      overtake();
      const inputs = inputsOf(snap);
      const next = await build(snap).slowly();
      if (uses !== before) continue;
      overtake();
      return use(snap, inputs, next);
    }
    return scanAsync({ full: true });
  };
  const p = ofs.then(run);
  ofs = p.catch(() => {});
  return p;
};

let asyncRun = null;
let asyncAgain = false;
let asyncForce = false;
let asyncWalk = false;
let workerWalks = 0;
// force: build even if nothing it is built from moved; full: re-date every
// file (no folder-date skipping — scanwalk.js); walk: false: see rebuild()
let asyncFull = false;
const scanAsync = ({ force = false, full = false, walk = true } = {}) => {
  if (asyncRun) {
    asyncAgain = true;
    asyncForce = asyncForce || force;
    asyncFull = asyncFull || full;
    asyncWalk = asyncWalk || walk;
    return asyncRun;
  }
  asyncForce = force;
  asyncFull = full;
  asyncWalk = walk;
  asyncRun = (async () => {
    // (never over before it is called a run: one with nothing to read and nothing to build has no other
    // wait in it, ended first, and stood there as a run for good: the library was never read again)
    await null;
    try {
      do {
        asyncAgain = false;
        const f = asyncForce;
        asyncForce = false;
        const syncBefore = syncScans;
        const read = asyncWalk || !lastSnap;
        asyncWalk = false;
        let snap = lastSnap;
        if (read) try {
          const full = workerWalks++ % FULL_WALK_EVERY === 0 || asyncFull;
          asyncFull = false;
          snap = keepUnread(await scanworkerLib().walk(walkOpts(!full), { have: lastSnap }));
        } catch (e) {
          // the walk did not come back in time (a drive that stopped answering mid-walk): this
          // round is given up, the index stays as it was
          if (!(e && e.timeout)) throw e;
          console.warn(`[scan] ${e.message} — the library keeps what it had; the drives are checked again`);
          break;
        }
        if (read) scanStats.async++;
        // a scan on the main thread landed while this walk was out, or while it was being
        // built from: it saw the disk later than this walk did, so this one is not applied
        if (syncScans !== syncBefore) continue;
        const inputs = inputsOf(snap);
        const next = f || mustBuild(inputs) ? await build(snap).slowly() : null;
        if (syncScans === syncBefore) use(snap, inputs, next);
      } while (asyncAgain);
    } finally {
      asyncRun = null;
    }
    return index;
  })();
  return asyncRun;
};

// What is known ABOUT the files changed (words, ids, the names of tracks), not the
// files: built again from the last walk.
const rebuild = () => scanAsync({ walk: false });

// ---------- start-up: the last run's walk, at once ----------
// The walk that built the index is kept on disk (data/cache/library-walk.json;
// missing or damaged is a first start). At start-up the index is built from it
// before the port is listening, and the first worker walk (server.js, after listen)
// brings it up to date. With nothing saved, library requests wait for that walk
// (libraryReady).
const SAVED_V = 2;
const savedFile = () => path.join(config.CACHE_DIR, "library-walk.json");
const savedAs = (snap) => `${snap.hash}|${JSON.stringify(snap.devs || {})}`;
let savedHash = null;
let saving = false;
let saveNext = null; // a newer walk that arrived while one was being written
// (a few megabytes: made in pieces, a few milliseconds at a time)
const walkText = function* (snap) {
  const text = [JSON.stringify({ v: SAVED_V, roots: { movies: config.LIBRARIES.movies, shows: config.LIBRARIES.shows }, hash: snap.hash, devs: snap.devs }).slice(0, -1)];
  for (const what of ["dirs", "dirAt", "files", "sums"]) {
    const keys = Object.keys(snap[what]);
    text.push(`,"${what}":{`);
    for (let i = 0; i < keys.length; i += 200) {
      const some = {};
      for (const k of keys.slice(i, i + 200)) some[k] = snap[what][k];
      text.push((i ? "," : "") + JSON.stringify(some).slice(1, -1));
      yield;
    }
    text.push("}");
  }
  text.push("}");
  return text;
};
const saveWalk = async (snap) => {
  if (!snap) return;
  if (saving) { saveNext = snap; return; }
  if (savedAs(snap) === savedHash) return;
  saving = true;
  const file = savedFile();
  // a temp name of this process's own: another process of the same checkout
  // (a tool, a test file) saving at the same moment never writes into it
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    await fs.promises.writeFile(tmp, await slices.slowly(walkText(snap)));
    // (Windows refuses while a scanner or a backup has the old file open: once more in a moment)
    for (let left = 10; ; left--) {
      try { await fs.promises.rename(tmp, file); break; } catch (e) {
        if (!left || !/^(EPERM|EBUSY|EACCES)$/.test(e.code)) throw e;
        await new Promise((r) => setTimeout(r, 100).unref());
      }
    }
    savedHash = savedAs(snap);
  } catch { fs.unlink(tmp, () => {}); }
  saving = false;
  const next = saveNext;
  saveNext = null;
  return saveWalk(next);
};
const readSavedWalk = () => {
  try {
    const d = JSON.parse(fs.readFileSync(savedFile(), "utf8"));
    if (!d || d.v !== SAVED_V || !d.dirs || !d.files || !d.dirAt || !d.sums) return null;
    const same = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);
    if (!same(d.roots && d.roots.movies, config.LIBRARIES.movies) || !same(d.roots && d.roots.shows, config.LIBRARIES.shows)) return null;
    savedHash = savedAs(d);
    return { dirs: d.dirs, dirAt: d.dirAt, files: d.files, sums: d.sums, hash: d.hash, devs: d.devs, calls: { readdir: 0, stat: 0 }, reused: 0, saved: true };
  } catch {
    return null;
  }
};
let firstResolve;
const firstScan = new Promise((r) => { firstResolve = r; });
// -> true when the index came from the saved walk
const boot = () => {
  const snap = readSavedWalk();
  if (!snap) return false;
  try {
    apply(snap);
    console.log(`[scan] library from the last run: ${index.movies.length} movies, ${index.shows.length} shows (the folders are read again in the background)`);
    return true;
  } catch (e) {
    console.warn(`[scan] the saved walk could not be used (${(e && e.message) || e}); reading the folders`);
    return false;
  }
};

// Express middleware: until the library has been read once, a request that needs it
// waits for that (20 s at most). The health check, who-am-I, sign-in and the app
// shell never wait.
const READY_WAIT_MS = 20 * 1000;
const NEEDS_LIBRARY = /^\/(api|stream|img|offline|clipwave)\//; // (clipwave: routes/clipwave.js)
const NEVER_WAITS = /^\/api\/(ping|me|server-info|usage)$|^\/api\/auth\//;
const libraryReady = (req, res, next) => {
  if (index.scannedAt || !NEEDS_LIBRARY.test(req.path) || NEVER_WAITS.test(req.path)) return next();
  let done = false;
  const go = () => { if (!done) { done = true; clearTimeout(t); next(); } };
  const t = setTimeout(go, READY_WAIT_MS);
  firstScan.then(go);
};

// The folder names directly in a library root, as the last walk saw them (null when
// the walk has not read it): for a question that must not read a network drive on
// the way (media/downloads.js: where does a show live?).
const rootFolders = (root) => {
  const list = lastSnap && lastSnap.dirs && lastSnap.dirs[root];
  return list ? list.filter((e) => e[1] === scanwalk.DIR && scanwalk.isTitle(e[0])).map((e) => e[0]) : null;
};
// The device a library folder was on when it last held anything (lib/libroots.js)
const rootDev = (root) => (lastSnap && lastSnap.devs ? lastSnap.devs[root] : undefined);
// A library file's { size, mtimeMs, born } as the last walk saw it, or null when the walk did not
// date it (not a video / extra / subtitle, not in the library).
const walkedStat = (absPath) => {
  const f = lastSnap && lastSnap.files[absPath];
  return f ? { size: f[0], mtimeMs: f[1], born: f[2] || 0 } : null;
};

// Run fn with the last walk's dates standing in for the disk (the background work
// lists right after a scan; statsnap.js). knownOnly: answer only for files the walk
// dated (anything else: the disk), for a request, where a file may have arrived
// since the walk.
const withLastWalk = (fn, { knownOnly = false } = {}) => {
  if (!lastSnap) return fn();
  const snap = lastSnap;
  return statsnap.within(knownOnly ? (p) => { const f = snap.files[p]; return f ? { size: f[0], mtimeMs: f[1] } : undefined; } : snapLookup(snap), fn);
};

// ---------- background enrichment (ffprobe queue) ----------

let enriching = false;

const allVideoPaths = () => {
  const paths = [];
  for (const m of index.movies) {
    const entry = registry.get(m.id);
    if (entry) paths.push(entry.path, ...otherVideosOf(m.id));
  }
  for (const s of index.shows) {
    for (const season of s.seasons) {
      for (const ep of season.episodes) {
        const entry = registry.get(ep.id);
        if (entry) paths.push(entry.path);
      }
    }
  }
  return paths;
};

const enrich = () => {
  if (enriching || !config.ffmpegAvailable) return;
  enriching = true;

  // (with the date the walk saw: a file replaced under its old name is probed again)
  const paths = allVideoPaths().filter((p) => { const w = walkedStat(p); return metadata.needsProbe(p, w ? w.mtimeMs : null); });
  let i = 0;
  let probed = 0; // (a file that is not there at the moment gives no answer)

  const step = () => {
    if (i >= paths.length) {
      // "enriched" says what this pass found: how many files it probed, and whether this
      // is the first pass to finish since the server started. A pass runs every ten
      // minutes: one with neither must not make every device ask again (enrichedChanged
      // below).
      const finish = () => {
        enriching = false;
        const first = !index.enriched;
        index.enriched = true;
        events.emit("enriched", { probed, first });
      };
      if (probed > 0) {
        // rebuild the index with the new metadata (the walk off the event loop)
        scanAsync()
          .catch((e) => { console.warn(`[scan] rescan after probing failed: ${(e && e.message) || e}`); scan(); })
          .then(() => events.emit("updated"))
          .finally(finish);
        return;
      }
      finish();
      return;
    }
    const p = paths[i++];
    // One file at a time, waited for and not blocked on
    // (metadata.probeAsync): requests are answered while ffprobe runs.
    const had = metadata.getCached(p); // (tagged anew: the walk's date is the old one, and there is nothing to probe)
    metadata
      .probeAsync(p)
      .then((r) => { if (r && r !== had) probed++; }, () => {})
      .then(() => setImmediate(step));
  };
  step();
};

// Videos that need OCR: bitmap embedded subs, no usable subtitles
const bitmapOnlyVideos = () => {
  const jobs = [];
  const check = (item) => {
    const entry = registry.get(item.id);
    if (!entry) return;
    const meta = metadata.getCached(entry.path);
    if (!meta) return;
    const hasBitmap = meta.subtitleStreams.some((s) => !s.text);
    if (hasBitmap && item.subtitles.length === 0) {
      jobs.push({ path: entry.path, name: path.basename(entry.path) });
    }
  };
  return { jobs, check };
};

// Subtitle tracks nothing names (embedded text streams with no language tag or
// telling title, sidecars whose file name says no language) that media/sublang.js
// has not read yet. -> jobs for sublang.enqueue
const unnamedSubtitleWork = () => {
  const jobs = [];
  const check = (item) => {
    const entry = registry.get(item.id);
    if (!entry) return;
    const meta = metadata.getCached(entry.path);
    const unnamed = sublang.unnamedTracks(meta);
    if (unnamed.length && !sublang.known(entry.path, meta.mtime)) {
      jobs.push({ kind: "video", path: entry.path, indices: unnamed.map((s) => s.index) });
    }
    for (const t of item.subtitles || []) {
      if (t.embedded || t.lang || !t.url) continue;
      const sub = registry.get(t.url.split("/").pop());
      if (sub && sub.path && !sublang.known(sub.path)) jobs.push({ kind: "file", path: sub.path });
    }
  };
  return { jobs, check };
};

// Sidecars of videos that carry a text track of their own, not yet lined up against
// it (media/sublang.js "sync" jobs: media/subsync.js align). The reference is the
// file's own English track when it has one (not SDH, never a forced one), else its
// first full text track.
const subtitleSyncWork = () => {
  const jobs = [];
  const check = (item) => {
    const entry = registry.get(item.id);
    if (!entry) return;
    const meta = metadata.getCached(entry.path);
    const text = ((meta && meta.subtitleStreams) || []).filter((s) => s.text && !s.forced && !/forced/i.test(s.title || ""));
    if (!text.length) return;
    const detected = sublang.forVideo(entry.path, meta.mtime) || {};
    const english = (s) => (subnames.normLang(s.language) || {}).code === "en" || (detected[s.index] || {}).lang === "eng";
    const ref = (text.find((s) => english(s) && !s.sdh) || text.find(english) || text[0]).index;
    const subs = [];
    for (const t of item.subtitles || []) {
      if (t.embedded || !t.url) continue;
      const sub = registry.get(t.url.split("/").pop());
      if (sub && sub.path && !sublang.syncKnown(sub.path, entry.path)) subs.push(sub.path);
    }
    if (subs.length) jobs.push({ kind: "sync", path: entry.path, ref, subs });
  };
  return { jobs, check };
};

// One of these lists over the whole library, at once or a few ms at a time. (The dates
// they compare come from the last walk, not the disk: statsnap.js.)
const overLibrary = (of) => {
  const { jobs, check } = of();
  return (function* () {
    for (const m of index.movies) { check(m); yield; }
    for (const s of index.shows) for (const season of s.seasons) for (const ep of season.episodes) { check(ep); yield; }
    return jobs;
  })();
};
const listNow = (of) => () => withLastWalk(() => slices.finish(overLibrary(of)));
const listSlowly = (of) => () => slices.slowly(overLibrary(of), { by: (gen, ms) => withLastWalk(() => slices.step(gen, ms)) });

// Did an "enriched" pass change what clients have? (No info at all — an
// emitter from before the info existed — counts as yes.)
const enrichedChanged = (info) => !info || info.probed > 0 || !!info.first;

const allItems = () => [...index.movies, ...index.shows];

// id -> the film, the show, or the episode with its show. A map, not a walk of the
// library: Home asks about every row of a history, thousands a request, and most of
// them (a streamed title's `torrent|…` key) are not in the library at all. Built on
// first use after a scan; the first match wins (films, then each show followed by
// its own episodes).
let lookup = null;
let lookupOf = { movies: null, shows: null, nMovies: -1, nShows: -1 };
const lookupMap = () => {
  if (
    lookup && lookupOf.movies === index.movies && lookupOf.shows === index.shows &&
    lookupOf.nMovies === index.movies.length && lookupOf.nShows === index.shows.length
  ) return lookup;
  const map = new Map();
  for (const m of index.movies) if (m && !map.has(m.id)) map.set(m.id, { item: m });
  for (const s of index.shows) {
    if (!s) continue;
    if (!map.has(s.id)) map.set(s.id, { item: s });
    for (const season of s.seasons || []) {
      for (const ep of (season && season.episodes) || []) {
        if (ep && !map.has(ep.id)) map.set(ep.id, { ep, show: s });
      }
    }
  }
  lookup = map;
  lookupOf = { movies: index.movies, shows: index.shows, nMovies: index.movies.length, nShows: index.shows.length };
  return map;
};

// The film copies a movie has besides its own file: [{ id, height, … }].
const filmCopiesOf = (movieId) => filmCopies.get(movieId) || [];

const findById = (id) => {
  const hit = lookupMap().get(id);
  if (!hit) {
    // another version of a film: the film, with this file in it
    const film = filmOfCopy.has(id) ? lookupMap().get(filmOfCopy.get(id)) : null;
    const file = film && filmCopiesOf(film.item.id).find((f) => f.id === id);
    return file ? { ...film.item, ...file, copyOf: film.item.id } : null;
  }
  if (hit.item) return hit.item;
  // an episode: a fresh object every time (callers add to it)
  const s = hit.show;
  return { ...hit.ep, showId: s.id, showTitle: s.title, cover: s.cover };
};

const resolve = (id) => registry.get(id) || registry.get(byPath.get(seconds.get(id))) || null;

// The library folder this path is in: of two inside each other the inner one (innerRoots).
const rootAt = (abs, roots) => {
  const { isUnder } = require("../lib/libroots");
  return (roots || []).filter((r) => isUnder(abs, [r])).sort((a, b) => b.length - a.length)[0] || null;
};

// The id a library video's path has of its own: what its addresses carried before a
// pin (media/idpins.js) gave the file the title's old id. -> id | null
const ownIdOf = (videoAbs) => {
  const root = videoAbs && rootAt(videoAbs, [...(config.LIBRARIES.movies || []), ...(config.LIBRARIES.shows || [])]);
  return root ? makeId("video", relTo(root, videoAbs)) : null;
};

// The id of the show folder this episode is in. Of a series in two folders the listing has
// one id (mergeDuplicateShows), and which one changes with the number of episodes. -> id | null
const showIdAt = (abs) => {
  const root = rootAt(abs, config.LIBRARIES.shows);
  return root ? makeId("show", relTo(root, abs).split(path.sep)[0]) : null;
};

// A library video's subtitle FILES as the disk has them now, by the rules the
// listing is built with (findSubtitleFiles), each with the id its address carries.
// For a question about ONE title that must not depend on the last build
// (routes/subtitles.js: is this track this title's?). -> [{ id, path }]
const subtitleFilesOf = (videoAbs) => {
  if (!videoAbs || building) return [];
  const dir = path.dirname(videoAbs);
  const extraDirs = [];
  const root = rootAt(videoAbs, config.LIBRARIES.shows);
  const rel = root ? relTo(root, dir) : "";
  const first = rel.split(path.sep)[0];
  if (first && first !== rel) extraDirs.push(path.join(root, first));
  try {
    return findSubtitleFiles(dir, path.basename(videoAbs), extraDirs).map((f) => {
      const abs = path.join(f.dir, f.file);
      return { id: makeId("subtitle", relTo(config.ROOT, abs)), path: abs };
    });
  } catch {
    return [];
  }
};

module.exports = {
  audioTracksOf,
  index,
  events,
  scan,
  scanOf,
  scanAsync,
  rebuild,
  boot,
  libraryReady,
  walkedStat,
  allVideoPaths,
  rootFolders,
  rootDev,
  withLastWalk,
  scanStats: () => ({ ...scanStats, version: index.version, worker: (() => { try { return require("./scanworker").stats(); } catch { return null; } })() }),
  enrich,
  isEnriching: () => enriching,
  enrichedChanged,
  resolve,
  subtitleFilesOf,
  ownIdOf,
  showIdAt,
  idForPath,
  otherVideosOf,
  filmCopiesOf,
  findById,
  allItems,
  subtitleSyncWork: listNow(subtitleSyncWork),
  audioSyncWork: listNow(audioSyncWork),
  // what the background passes have to do in the whole library -> Promise<[job]>
  work: { ocr: listSlowly(bitmapOnlyVideos), language: listSlowly(unnamedSubtitleWork), subtitleSync: listSlowly(subtitleSyncWork), audioSync: listSlowly(audioSyncWork) },
  starBest,
  makeId,
  subtitleDownloadName,
  // Test-only: folding "<Title>" and "<Title> (<Year>)" folders into one entry
  // must never drop an episode or renumber a season.
  _internals: { cleanEpisodeTitle, relTo, registrySize: () => registry.size, idMemoSize: () => idMemo.size, mergeDuplicateShows, uniqueLabels, naturalCompare, isCopyName, copyLastCompare },
};
