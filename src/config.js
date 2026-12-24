// Central configuration: config.json + resolved tool paths + data dirs.
const fs = require("fs");
const path = require("path");
const { exec, execSync } = require("child_process");
const textOf = require("./lib/textof");

const ROOT = path.join(__dirname, "..");
// Where config.json, .env and data/ live: beside the code, or in AURORA_HOME
// (the tests run on a temp folder this way).
const HOME = process.env.AURORA_HOME ? path.resolve(process.env.AURORA_HOME) : ROOT;
const DATA_DIR = path.join(HOME, "data");
const CACHE_DIR = path.join(DATA_DIR, "cache");

for (const dir of [DATA_DIR, CACHE_DIR]) require("./lib/util").makeDir(dir);

// Secrets live in .env (gitignored): plain KEY=VALUE lines, # comments. Real
// environment variables win over the file.
try {
  for (const line of textOf(fs.readFileSync(path.join(HOME, ".env"))).split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    const value = m[2].replace(/^(["'])(.*)\1$/, "$2");
    if (!(m[1] in process.env)) process.env[m[1]] = value;
  }
} catch {} // no .env is fine — everything it carries is optional

let userConfig = {};
try {
  userConfig = JSON.parse(textOf(fs.readFileSync(path.join(HOME, "config.json"))));
} catch (err) {
  console.warn("config.json missing or invalid, using defaults:", err.message);
}
// Every key checked (lib/configcheck.js): an unknown one is a warning; a bad value
// is taken out here, so its default applies, and named in the log. Never a crash.
try {
  const configcheck = require("./lib/configcheck");
  configcheck.remember(configcheck.check(userConfig, { apply: true }));
} catch (e) {
  console.warn("[config] the settings could not be checked:", e && e.message);
}

// Always the full path of a program: spawn() uses no shell, so PATH shims that
// satisfy execSync can fail there (lib/whichtools.js).
const isWindows = process.platform === "win32";
const TOOLS = ["ffmpeg", "ffprobe", "tesseract", "aria2c", "python", "python3"];
let located = null;
const resolveExe = (name) => {
  const whichtools = require("./lib/whichtools");
  if (!TOOLS.includes(name)) return whichtools.locate([name])[name] || null;
  if (!located) located = whichtools.locate(TOOLS);
  return located[name] || null;
};

const FFMPEG = resolveExe("ffmpeg");
const FFPROBE = resolveExe("ffprobe");

const TESSERACT =
  resolveExe("tesseract") ||
  (isWindows && fs.existsSync("C:\\Program Files\\Tesseract-OCR\\tesseract.exe")
    ? "C:\\Program Files\\Tesseract-OCR\\tesseract.exe"
    : null);

// aria2c drives download-to-library (streaming stays on WebTorrent): it knows
// exactly how many bytes of a file are on disk and whether it is finished. From
// PATH, from winget's package folder (winget updates PATH only for new shells), or
// "aria2Path".
const ARIA2 = (() => {
  if (userConfig.aria2Path && fs.existsSync(userConfig.aria2Path)) return userConfig.aria2Path;
  const onPath = resolveExe("aria2c");
  if (onPath) return onPath;
  if (!isWindows) return null;
  const candidates = [];
  const wingetPackages = path.join(
    process.env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Packages");
  try {
    for (const dir of fs.readdirSync(wingetPackages)) {
      if (!/^aria2\./i.test(dir)) continue;
      const pkg = path.join(wingetPackages, dir);
      for (const sub of fs.readdirSync(pkg)) {
        candidates.push(path.join(pkg, sub, "aria2c.exe"));
      }
    }
  } catch {}
  candidates.push("C:\\Program Files\\aria2\\aria2c.exe");
  return candidates.find((p) => fs.existsSync(p)) || null;
})();

// Asked for when something first wants it (subtitle OCR): starting python only
// to read its version held up every boot.
let pythonPath;
const python = () => (pythonPath === undefined ? (pythonPath = findPython()) : pythonPath);
// `python` is often absent on Linux (only `python3` exists); try both.
const pythonExe = () => resolveExe("python") || resolveExe("python3");
const versionOf = (exe) => [`"${exe}" --version 2>&1`, { encoding: "utf-8", shell: isWindows ? undefined : "/bin/sh", timeout: 10000, windowsHide: true }];
const findPython = () => {
  const p = pythonExe();
  if (!p) return null;
  try {
    return /Python 3/.test(execSync(...versionOf(p))) ? p : null;
  } catch {
    return null;
  }
};
// The same without holding anybody up: the server asks as it starts.
let looking = null;
const lookForPython = () => (looking = looking || new Promise((resolve) => {
  const p = pythonExe();
  if (!p) return resolve((pythonPath = null));
  exec(...versionOf(p), (err, out) => resolve((pythonPath = !err && /Python 3/.test(out) ? p : null)));
}));

// The server times this machine after a start (encoding, graphics card, drives).
// AURORA_MEASURE=0 turns it off, as the tests' servers do.
const MEASURE = process.env.AURORA_MEASURE !== "0";

module.exports = {
  ROOT,
  HOME,
  MEASURE,
  DATA_DIR,
  CACHE_DIR,
  PORT: userConfig.port || 4000,
  LIBRARIES: {
    movies: (userConfig.libraries && userConfig.libraries.movies) || [],
    shows: (userConfig.libraries && userConfig.libraries.shows) || [],
  },
  // (20 minutes by default on a low-power machine — lib/power.js; a value
  // set here is always kept)
  SCAN_INTERVAL_MS: (userConfig.scanIntervalMinutes || (require("./lib/power").decide(userConfig.powerProfile).profile === "low" ? 20 : 10)) * 60 * 1000,
  // "auto" (default) | "low" | "normal": what lib/power.js may trim on a small machine
  POWER_PROFILE: userConfig.powerProfile || "auto",
  SCAN_INTERVAL_WHY: userConfig.scanIntervalMinutes ? "set in config.json" : require("./lib/power").decide(userConfig.powerProfile).profile === "low" ? "the low-power profile" : "the default",
  AUTO_OCR: userConfig.autoOcrSubtitles !== false,
  ONLINE_METADATA: userConfig.onlineMetadata !== false,
  // Intro / recap / credits timestamps from the public databases (SkipDB, TheIntroDB)
  // where Aurora's own detector has nothing (media/skipsegments.js). Only IMDb id,
  // season, episode and runtime leave the server.
  SKIP_DATABASES: userConfig.skipDatabases !== false,
  TMDB_KEY: process.env.TMDB_API_KEY || userConfig.tmdbApiKey || null,
  // Admin panel password. No default: unset means the admin panel (and every
  // admin API/WS surface) stays locked for everyone until one is configured.
  ADMIN_PASSWORD: process.env.AURORA_ADMIN_PASSWORD || userConfig.adminPassword || null,
  // What the UI calls whoever runs this server ("Ask <name> to approve you").
  ADMIN_NAME: userConfig.adminName || "the admin",
  // AI recommender (OpenRouter). Without a key the whole feature stays dark: the route
  // reports it off and the client never shows the tab. The env var wins, so the key
  // need not live in a file.
  OPENROUTER_KEY: process.env.OPENROUTER_API_KEY || userConfig.openrouterApiKey || null,
  // The model for every AI feature, through OpenRouter (lib/llm.js); "aiModel"
  // overrides it. Claude Haiku 5.5: cheap ($0.10 in / $0.50 out per million tokens),
  // caches prefixes from 512 tokens (every feature sends its big stable part first),
  // follows the era / length / type rules, gives strict structured output, and takes a
  // film's whole subtitle track in its context.
  // It thinks by default, which made a mood search take 17 s (median), so lib/llm.js
  // turns that off: 4.2 s. It rejects temperature / top_p / top_k and assistant
  // prefill.
  // Smaller and faster models tried for the same prompt ignored the era rule or rambled.
  AI_MODEL: userConfig.aiModel || "anthropic/claude-haiku-5.5",
  // Tried in order when the model errors, is down, rate-limited or retired
  // (OpenRouter's `models` list). From another provider, so that one outage cannot
  // take out both. [] turns the fallback off.
  AI_FALLBACKS: Array.isArray(userConfig.aiFallbackModels)
    ? userConfig.aiFallbackModels.filter((m) => typeof m === "string" && m)
    : ["google/gemini-3.1-flash-lite"],
  // Which host serves the model first (OpenRouter provider slugs; the others stay
  // allowed). Each host keeps its OWN prompt cache, and spread over five of them the
  // cache was missed (28 % of recommender input written again). These two were the
  // quickest (~3.0 s for a 7-pick call). [] leaves it to OpenRouter.
  AI_PROVIDERS: Array.isArray(userConfig.aiProviders)
    ? userConfig.aiProviders.filter((m) => typeof m === "string" && m)
    : ["google-vertex", "azure"],
  // Hebrew subtitles translated by the same provider and key when a title has none
  // (media/subai.js). { "enabled": false } turns it off. The rest are budgets, by the
  // names of subai.js DEFAULTS: model, maxCues, maxUsd per title, dailyTitles,
  // dailyUsd, priceIn/priceOut (USD per million tokens), effort, glossary, context.
  SUB_AI: userConfig.subtitleAi && typeof userConfig.subtitleAi === "object" ? userConfig.subtitleAi : {},
  TORRENTS: userConfig.torrents !== false,
  // "preconvert": false stops play-ready copies being made after a download;
  // "offlineCacheGb" caps the disk the phone-download copies may use (default 8).
  preconvert: userConfig.preconvert !== false,
  offlineCacheGb: userConfig.offlineCacheGb,
  // Who a push service may contact about this server: "mailto:you@example.com"
  // or an https URL. Apple is strict about it; see lib/push.js.
  PUSH_CONTACT: process.env.AURORA_PUSH_CONTACT || userConfig.pushContact || null,
  // The Android phone app's signing-certificate SHA-256, for
  // /.well-known/assetlinks.json. Unset = read from public/aurora-phone.apk's own
  // signature (lib/apksign.js). "AB:CD:…" or plain hex; several comma-separated, or an
  // array in config.json.
  PHONE_CERT_SHA256: process.env.AURORA_PHONE_CERT_SHA256 || userConfig.phoneCertSha256 || null,
  // Join the recommended source's swarm the moment its sources list opens, so
  // pressing Play lands on a warm torrent. "prewarmStreams": false disables.
  PREWARM: userConfig.prewarmStreams !== false,
  // Downloads start on their own; an admin is asked only when the library volume would
  // be left with less than this much free space (percent; 0 = always start).
  DOWNLOAD_MIN_FREE_PERCENT:
    typeof userConfig.downloadMinFreePercent === "number" ? userConfig.downloadMinFreePercent : 10,
  // The second-source race for slow downloads (media/dlrace.js): unset = on, false =
  // off, an object overrides single thresholds by the names of its DEFAULTS.
  DOWNLOAD_RACE: userConfig.downloadRace,
  // Downloads (docs/downloads.md). Each is an object of overrides by name, read by its
  // module's resolveConfig(); unset = the defaults.
  //   downloadHealth    when a download is stalled / dead (media/dlhealth.js)
  //   downloadPriority  classes, ageing, pre-empting (media/dlprio.js)
  //   downloadEngine    aria2's own options (media/aria2.js engineArgs):
  //                     { listenPort, dhtListenPort, dht, peerExchange, trackers,
  //                       excludeTrackers, fileAllocation, diskCache, peerSpeedTarget }
  DOWNLOAD_HEALTH: userConfig.downloadHealth,
  DOWNLOAD_PRIORITY: userConfig.downloadPriority,
  // The overnight preparation's clock and thresholds (media/overnightplan.js TIMING,
  // by name). Its switch, hours and disk budget are the admin's (settings.json
  // "overnight").
  OVERNIGHT: userConfig.overnight && typeof userConfig.overnight === "object" ? userConfig.overnight : {},
  // Every video file is looked through once for missing parts (media/filecheck.js).
  FILE_CHECK: userConfig.fileCheck !== false,
  DOWNLOAD_ENGINE: userConfig.downloadEngine && typeof userConfig.downloadEngine === "object" ? userConfig.downloadEngine : {},
  NOTIFICATIONS: userConfig.notifications || {},
  // ---- password reset by email (lib/mailer.js), off unless set ----
  // `publicUrl`: where links sent by email point (never a request's Host).
  PUBLIC_URL: typeof userConfig.publicUrl === "string" ? userConfig.publicUrl : null,
  PASSWORD_RESET: userConfig.passwordReset && typeof userConfig.passwordReset === "object" ? userConfig.passwordReset : {},
  // ---- backups (lib/backup.js) ----
  // Where the daily snapshot is written. The default sits beside the data it protects:
  // it guards against a corrupt file or a mistake, NOT against losing the disk. Point
  // it at another drive for that. `"backups": false` switches the snapshot off.
  BACKUP_DIR: path.resolve(HOME, process.env.AURORA_BACKUP_DIR || userConfig.backupDir || path.join(DATA_DIR, "backups")),
  // A SECOND place every snapshot is copied to and verified in: another drive, a NAS
  // share, a synced folder. Unset = no second copy.
  BACKUP_MIRROR_DIR: (process.env.AURORA_BACKUP_MIRROR_DIR || userConfig.backupMirrorDir)
    ? path.resolve(HOME, process.env.AURORA_BACKUP_MIRROR_DIR || userConfig.backupMirrorDir)
    : null,
  BACKUPS: userConfig.backups !== false,
  // How many snapshots are kept: { "daily": 7, "weekly": 4, "monthly": 3 }.
  BACKUP_KEEP: userConfig.backupKeep && typeof userConfig.backupKeep === "object" ? userConfig.backupKeep : {},
  // ---- health alerts (lib/health.js) ----
  // Thresholds, all optional: { "diskWarnPercent": 10, "diskWarnGb": 20,
  // "diskCriticalPercent": 5, "diskCriticalGb": 5, "backupMaxAgeHours": 48,
  // "repeatHours": 12 }. `"health": false` switches the alerts off.
  HEALTH: userConfig.health === false ? false : (userConfig.health && typeof userConfig.health === "object" ? userConfig.health : {}),
  // ---- the healer (lib/healer.js) ----
  // { "autoRepair": false }   checks still run, nothing is repaired by itself
  // { "off": ["backup-now"] } single repairs switched off, by name (sweep-streams,
  //                            patch-webtorrent, rescan, backup-now, jit-forget-changed)
  // { "ai": true }            a never-seen error may be explained by the model,
  //                            once (advice only; default off)
  HEALER: userConfig.healer && typeof userConfig.healer === "object" ? userConfig.healer : {},
  // Dead-man's switch: a URL fetched every five minutes while the server is
  // alive (healthchecks.io and the like alert when the pings STOP).
  HEALTH_PING_URL: process.env.AURORA_HEALTH_PING_URL || userConfig.healthPingUrl || null,
  // Extra Web Push hosts allowed beyond the built-in browser push services
  // (lib/push.js): ["push.example.com", "*.push.example.net"].
  PUSH_HOSTS: Array.isArray(userConfig.pushHosts) ? userConfig.pushHosts : [],
  // The sign-in mode when data/settings.json carries none (a fresh data folder, or
  // settings.json deleted): the live value is the admin panel's (lib/authmode.js). The
  // old names "hybrid" / "required" are read as transition / closed.
  AUTH_MODE: ["open", "transition", "closed", "hybrid", "required"].includes(userConfig.authMode)
    ? userConfig.authMode
    : "open",
  // What kind of disk a library root is, when the OS's answer is wrong or
  // missing (lib/disktype.js): { "<folder>": "hdd" | "ssd" | "network" }.
  DISK_TYPES: userConfig.diskTypes && typeof userConfig.diskTypes === "object" ? userConfig.diskTypes : null,
  // Hardware video encoding for the quality ladder (media/hwenc.js): "auto" (a card
  // whose boot check passed and whose picture was measured as good as the CPU's, while
  // a session is free), "on" (any card whose check passed) or "off". The admin's
  // setting outranks it.
  HW_ENCODE: userConfig.hwEncode ?? "auto",
  // How many hardware encodes at once (the card's driver has its own limit;
  // other programs may use some). Unset: what the boot check opened at once.
  HW_ENCODE_SESSIONS: userConfig.hwEncodeSessions || null,
  // Torrent streaming's upload cap, KB/s: remote viewers' streams share the uplink.
  // Unset or -1: no cap.
  // JIT_CACHE_GB: what the jit cache (kept segments, for a pause, a second viewer, a
  // restart) may hold on disk. Unset: 20. Kept segments also go while the disk has
  // under 5 GB free (media/jit.js).
  TORRENT_UPLOAD_KBPS: userConfig.torrentUploadKBps != null && Number.isFinite(Number(userConfig.torrentUploadKBps)) ? Number(userConfig.torrentUploadKBps) : -1,
  JIT_CACHE_GB: Number(userConfig.jitCacheGB) > 0 ? Number(userConfig.jitCacheGB) : 0,
  // ---- staying healthy ----
  // Per-client rate limits (lib/ratelimit.js): "enforce" (the default), "log" (count
  // what would be refused, refuse nothing), "off", or { "mode", "groups": { name: {
  // rate, burst, mode } } }.
  RATE_LIMITS: userConfig.rateLimits,
  // Outside providers (lib/upstream.js): per-host overrides,
  // { "hosts": { "api.themoviedb.org": { "concurrency": 4, "timeoutMs": 8000 } } }.
  UPSTREAM: userConfig.upstream && typeof userConfig.upstream === "object" ? userConfig.upstream : {},
  // The HTTP server's own limits (lib/httplimits.js):
  // { "headersTimeoutSec": 20, "requestTimeoutSec": 120, "keepAliveTimeoutSec": 75 }.
  HTTP: userConfig.http && typeof userConfig.http === "object" ? userConfig.http : {},
  // The reverse proxies whose X-Forwarded-For is believed (lib/ratelimit.js),
  // beyond this machine itself: ["172.17.0.1", "10.0.0.0/8"].
  TRUST_PROXY: Array.isArray(userConfig.trustProxy) ? userConfig.trustProxy : [],
  // WebSocket limits (realtime.js): { "maxPerAddress": 64, "maxMessageKb": 64, "mode" } (64 sockets an address, LAN addresses 4x; the mode follows "rateLimits").
  WS: userConfig.ws && typeof userConfig.ws === "object" ? userConfig.ws : {},
  FFMPEG,
  FFPROBE,
  get PYTHON() { return python(); },
  lookForPython,
  ARIA2,
  aria2Available: !!ARIA2,
  // RPC port for our own aria2c instance. Only bound on localhost.
  ARIA2_PORT: userConfig.aria2Port || 6801,
  ffmpegAvailable: !!(FFMPEG && FFPROBE),
  get ocrAvailable() { return !!(FFMPEG && FFPROBE && TESSERACT && python()); },
  VIDEO_EXTENSIONS: [".mp4", ".mkv", ".webm", ".avi", ".mov", ".m4v"],
  SUBTITLE_EXTENSIONS: [".srt", ".vtt"],
  IMAGE_EXTENSIONS: [".jpg", ".jpeg", ".png", ".webp"],
  EXTRA_EXTENSIONS: [".apk"],
};
