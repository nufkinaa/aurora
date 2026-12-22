// Aurora - personal streaming platform.
// Boot: load config, scan the library, start HTTP + WebSocket, enrich
// metadata in the background, auto-OCR bitmap subtitles as they're found.
// FIRST: patching console must happen before anything else logs, or the boot
// lines (library scan, ffmpeg/OCR availability) never reach the admin log view.
require("./src/lib/logbuffer");

const os = require("os");
const path = require("path");
const http = require("http");
const express = require("express");

const config = require("./src/config");
// A restore the admin asked for (Backups → Copies on every drive) is put in
// place NOW, before any store reads its file (lib/restoreboot.js): the data
// as it is is copied aside first. Nothing to do on an ordinary start.
require("./src/lib/restoreboot").applyPendingSync({ dataDir: config.DATA_DIR, backupDir: config.BACKUP_DIR, version: (() => { try { return require("./package.json").version; } catch { return null; } })() });
const scanner = require("./src/media/scanner");
const ocr = require("./src/media/ocr");
const online = require("./src/media/online");
const realtime = require("./src/realtime");

// Keep the server alive through library-internal throws. WebTorrent parses
// data from untrusted peers and can throw from deep async callbacks (e.g. the
// piece-picker's "null.missing"); those must never take the whole server down
// mid-stream. Log and carry on.
// A web peer (wss:// tracker) dropping its data channel makes webrtc-polyfill
// dispatch an 'error' event nobody listens for, which Node escalates to an
// uncaught exception. It is benign — the channel closes normally straight
// after — but it fired 38 times in a single session, and stack-traced noise
// that loud buries the exceptions that DO matter. Count them, don't narrate.
const isDroppedWebPeer = (err) =>
  !!err && /User-Initiated Abort|Ice connection closed/i.test(err.message || "");
let droppedWebPeers = 0;
const noteDroppedWebPeer = () => {
  droppedWebPeers++;
  // One line per 25 so a genuine storm is still visible.
  if (droppedWebPeers % 25 === 1) {
    console.warn(`[webrtc] ${droppedWebPeers} web peer(s) dropped mid-handshake (benign)`);
  }
};

// Under pm2 this guard is not the only listener. pm2 preloads its own APM
// before server.js (ProcessContainerFork -> modules/pm2-io-bpm), whose
// features/notify.js does a bare `console.error(error)` on EVERY uncaught
// exception and unhandled rejection, then reports it to the daemon as a
// process exception. That is where the prefix-less "OperationError:
// User-Initiated Abort" stack in the admin log came from — printed once per
// dropped peer, right beside our own quiet count. Listeners that were here
// before us are re-registered behind the same benign filter; anything else
// still reaches them untouched. Outside pm2 there are none and this is a no-op.
for (const ev of ["uncaughtException", "unhandledRejection"]) {
  for (const inherited of process.listeners(ev)) {
    const filtered = function (err, ...rest) {
      if (isDroppedWebPeer(err)) return;
      return inherited.call(this, err, ...rest);
    };
    // EventEmitter's own convention: removeListener(ev, inherited) still finds
    // it, so pm2 tearing its APM down keeps working.
    filtered.listener = inherited;
    process.removeListener(ev, inherited);
    process.on(ev, filtered);
  }
}

process.on("uncaughtException", (err) => {
  if (isDroppedWebPeer(err)) return noteDroppedWebPeer();
  console.error("[uncaughtException]", err && err.stack ? err.stack : err);
});
process.on("unhandledRejection", (reason) => {
  if (isDroppedWebPeer(reason)) return noteDroppedWebPeer();
  console.error("[unhandledRejection]", reason);
});

// Sweep stale torrent staging from previous runs (evictions whose
// destroyStore failed on Windows file locks, killed processes…) — it was
// found piling up 60+ GB on C:. Entries younger than 6h are kept so an
// in-flight download's staging survives a server restart. Runs BEFORE any
// torrent client exists, so nothing is locked.
{
  const fs = require("fs");
  const cutoff = Date.now() - 6 * 3600 * 1000;
  let freed = 0;
  // Both staging roots: WebTorrent's default store (streaming) and aria2's
  // download staging (see STAGING_ROOT in media/aria2.js).
  for (const stage of [path.join(os.tmpdir(), "webtorrent"), path.join(os.tmpdir(), "aurora-downloads")]) {
    try {
      for (const e of fs.readdirSync(stage, { withFileTypes: true })) {
        const abs = path.join(stage, e.name);
        try {
          if (fs.statSync(abs).mtimeMs < cutoff) {
            fs.rmSync(abs, { recursive: true, force: true });
            freed++;
          }
        } catch {}
      }
    } catch {}
  }
  if (freed) console.log(`[boot] swept ${freed} stale torrent staging entries`);
}

const app = express();
// Keep-alive 75 s (a TV on laggy Wi-Fi reuses its connections late —
// 2026-10-08), headers within 20 s and the whole request within 120 s (a
// client dripping its request a byte at a time no longer holds a socket for
// minutes), checked every 2 s: lib/httplimits.js has the numbers and why.
const server = require("./src/lib/httplimits").createServer(app, config.HTTP);

// Failing to bind must kill the process LOUDLY, and this listener must be
// registered FIRST: realtime.attach's WebSocketServer also listens for server
// errors and RE-EMITS them on the wss — which has no error listener, so
// EventEmitter throws mid-emit and any listener registered after ws never
// runs. That throw became an uncaughtException the keep-alive guard swallowed:
// a portless zombie kept its scanner and torrent client alive, and the STALE
// instance that still owned the port kept serving old code while pm2 showed
// the new one "online" (diagnosed live 2026-08-25, PIDs 36856/31544).
// Registered first, we exit before ws's re-emit can happen.
server.on("error", (err) => {
  console.error("[fatal] server failed to listen:", err && err.message ? err.message : err);
  process.exit(1);
});

// While the server is stopping (lib/shutdown.js) every answer closes its
// connection, so a keep-alive client's next request reaches the new process.
app.use(require("./src/lib/shutdown").middleware);

// Requests per route group, time to first byte, the slow-request line
// (lib/metrics.js — read at /api/admin/metrics and on Server → Health).
app.use(require("./src/lib/metrics").middleware);

// How long the server itself took over each data and stream answer, as the
// standard Server-Timing header (lib/servertiming.js) — so a slow start can
// be put down to the server, the line or the player. (Pictures too: the
// website's line measure, public/js/net.js, leaves the server's own time —
// a poster fetched from far away — out of the round trip.)
app.use(["/api", "/stream", "/img"], require("./src/lib/servertiming").middleware);

// Streams tell a reverse proxy in front not to buffer them (nginx: it would
// read a whole film into its own temp files — lib/nobuffer.js).
app.use(require("./src/lib/nobuffer").middleware);

// JSON bodies: 100 kB everywhere (the biggest real one, a usage batch, is a
// few kB), 16 kB for sign-in (a name, a password, a code). A body too big
// or not JSON is answered 413 / 400 in one quiet line, not a stack trace.
{
  const jsonDefault = express.json({ limit: "100kb" });
  const jsonSmall = express.json({ limit: "16kb" });
  app.use((req, res, next) => (req.path.startsWith("/api/auth/") ? jsonSmall : jsonDefault)(req, res, next));
}

// A stand-in for Google's sign-in pages, on PRIVATE TEST INSTANCES ONLY
// (auth-round): lib/googlemock.js lists the six conditions, every one of
// which a real server fails. Nothing is mounted otherwise.
if (require("./src/lib/googlemock").active()) app.use(require("./src/lib/googlemock").router());

// Gzip/deflate for text payloads. Measured on this library (35 titles):
// /api/home 1,060,613 B -> 174,613 B, /api/library 249,107 -> 39,875, the five
// stylesheets 92 KB -> ~18 KB, the eager module graph 260 KB -> ~70 KB. Nothing
// else on the box moves that much data for that little work.
//
// The filter is an allow-list, not `compression`'s default, on purpose: video,
// HLS segments and the APK must stream untouched (lib/compressible.js has the
// list and the reasons — HLS playlists are on it, segments never).
const compression = require("compression");
const zlib = require("zlib");
app.use(
  compression({
    threshold: 1024, // below ~1 KB the header overhead is most of the packet
    // Brotli negotiates automatically (compression >= 1.8), but its default
    // quality 4 is tuned for speed and LOSES to gzip on our stylesheets
    // (screens.css: 22,664 B br-q4 vs 21,211 B gzip). Measured 2026-08-25 on
    // the real payloads: q6 beats gzip ~5% on code and ~21% on /api/home
    // JSON at ~1-3ms per response; q9 shaves only ~2% more for 4x the CPU.
    brotli: { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 } },
    filter: require("./src/lib/compressible").filter,
  })
);

// IP bans apply to HTTP too
app.use((req, res, next) => {
  const ip = (req.ip || "").replace("::ffff:", "");
  if (realtime.bans.data[ip]) return res.status(403).send("Banned");
  next();
});

// AirPlay links (/air/<token>/stream/…): the address an Apple TV is handed
// with a film, which it fetches with no credential of its own. A good link
// becomes a request for that one title's stream, marked req.air and stripped
// of every credential; a bad, expired or out-of-scope one is refused here.
// BEFORE the wall, which lets a marked request through (lib/airtoken.js).
app.use(require("./src/lib/airtoken").middleware);

// authMode "closed" is the login-wall posture (any site, incl. nufurora.com):
// every data and stream route needs a session, not just the profile-
// parameterized ones — an open /api/library or /stream/* would hand the whole
// catalog and the videos themselves to anyone who finds the port. Sessionless
// holes are an explicit allowlist: health, auth itself, and non-secret
// display config. Admin surfaces pass on their own X-Admin-Password check,
// and the static shell stays open (the login screen needs its HTML/JS/CSS).
// The mode is read PER REQUEST (admin panel flips it live, no restart) —
// open and transition sail straight through.
{
  const authz = require("./src/lib/authz");
  const authmode = require("./src/lib/authmode");
  // exact paths (or the /api/auth/ subtree) — prefix matching would let a
  // future route named e.g. /api/me-something slip through the wall unnoticed
  // (usage: [analytics] a device the wall refuses may still say so — the
  // route keeps only its error reports then, routes/usage.js)
  const OPEN_PATHS = /^\/api\/(ping|me|server-info|usage)$|^\/api\/auth\//;
  // Everything that serves DATA: the API, video streams, avatars, the artwork
  // proxy-cache (/img/*), prepared offline copies (/offline/* — a whole film;
  // it was missing here until 1.6.91, so one could be fetched with no session)
  // and the generic URL proxy (/proxy). Deliberately NOT
  // gated: the app shell + login screen assets, /admin + /web shells (their
  // APIs gate themselves), /download and /download/phone (the TV and phone
  // installers — a device needs one before it can ever sign in; they carry no
  // personal data), and /.well-known/assetlinks.json (Android reads it with
  // no session).
  const GATED = (p) =>
    /^\/(api|stream|avatars|img|offline)\//.test(p) || p === "/proxy";
  // (bounded: the key is the start of any refused path, which a client with
  // no session chooses — lib/sayonce.js, perf-server 2026-11-10)
  const wallSaid = require("./src/lib/sayonce").sayOnce({ max: 500, windowMs: 60 * 1000 });
  app.use((req, res, next) => {
    if (authmode.get() !== "closed") return next();
    if (!GATED(req.path)) return next();
    if (OPEN_PATHS.test(req.path)) return next();
    // an AirPlay link, checked above: one title's stream, as the session that asked for it
    if (req.air) return next();
    if (authz.sessionFor(req)) return next();
    if (realtime.isAdmin(req)) return next();
    if (require("./src/lib/internalpass").ok(req)) return next(); // the server reading its own /img (blur-up)
    // Say what a refused request carried — a TV with no pictures (every
    // /img/* answered 401, 2026-10-09) is otherwise a silent wall. One line
    // per path prefix per minute, no secrets: only which credential was
    // present and whether the server knows it.
    const sessions = require("./src/lib/sessions");
    const cookieSid = authz.readCookie(req);
    const headerSid = req.headers["x-session"];
    const bucket = req.path.split("/").slice(0, 3).join("/");
    if (wallSaid(bucket)) {
      console.warn(
        `[auth] 401 ${bucket} ua=${String(req.headers["user-agent"] || "").slice(0, 40)}` +
          ` cookie=${cookieSid ? (sessions.get(cookieSid) ? "live" : "dead") : "none"}` +
          ` x-session=${headerSid ? (sessions.get(String(headerSid)) ? "live" : "dead") : "none"}` +
          ` token=${req.headers["x-profile-token"] ? "yes" : "no"}`,
      );
    }
    res.status(401).json({ error: "sign in first", signinRequired: true });
  });
}

// A forced password reset, and "signed out by the admin", in EVERY sign-in
// mode: a credential of a profile that owes a new password opens nothing but
// the routes that save one; a credential the admin ended sends its device
// back to the sign-in screen. The rule, the routes and the two refusals are
// in src/lib/resetgate.js. After the wall above, ahead of every router.
app.use(require("./src/lib/resetgate").middleware);

// Per-client rate limits on the public endpoints that ask an outside
// provider or burn CPU (lib/ratelimit.js; "log" mode unless config says
// "enforce"). After the wall and the reset gate: a signed-in device is
// counted by its session, anyone else by address.
app.use(require("./src/lib/ratelimit").middleware);
// [analytics] how long the heavy endpoints take to answer (lib/tel/timings.js)
app.use(require("./src/lib/tel/timings").middleware);
// Until the library has been read once (a first start: nothing saved from
// the last run — media/scanner.js boot()), what needs it waits for that
// first walk, 20 s at most, instead of answering from an empty library.
app.use(scanner.libraryReady);
// Blur-up placeholders ride along on JSON answers for clients that ask (lib/blurup.js).
app.use(require("./src/lib/blurup").middleware);
app.use(require("./src/routes/auth"));
app.use(require("./src/routes/api"));
app.use(require("./src/routes/profiles"));
app.use(require("./src/routes/household")); // recommendations between the people of the household (media/household.js)
app.use(require("./src/routes/group")); // "What do we watch tonight?" (lib/grouppick.js, media/groupdeck.js)
app.use(require("./src/routes/stream"));
app.use(require("./src/routes/airplay"));
app.use(require("./src/routes/ai"));
app.use(require("./src/routes/admin"));
app.use(require("./src/routes/admin-overview")); // what the admin screens open with
app.use(require("./src/routes/uploads")); // admin "Add your own file": uploads and Drive/Dropbox/web links (media/uploads.js)
app.use(require("./src/routes/requests"));
app.use(require("./src/routes/torrent"));
app.use(require("./src/routes/downloads"));
app.use(require("./src/routes/replace")); // "Problem with this copy? → Get another version" (media/replace.js)
app.use(require("./src/routes/subtitles"));
app.use(require("./src/routes/reports"));
app.use(require("./src/routes/usage"));
app.use(require("./src/routes/nextep"));
app.use(require("./src/routes/franchises")); // franchise order: the title page's "Part of …", the franchise page, the end card's next film (media/franchises)
app.use(require("./src/routes/avcaps")); // what a device can play, and how a title plays on it (TV round 2026-10-19)
// Clipwave (2026-11-26): the clip-making app reads the library through
// /clipwave/v1 with an access key the admin makes (routes/clipwave.js)
app.use(require("./src/routes/clipwave"));
app.use(require("./src/routes/nettune"));
app.use(require("./src/routes/proxy"));

// Processed profile avatars (re-encoded 256px JPEGs — see routes/profiles.js).
// Immutable long-cache is safe: re-uploads change the ?v the clients use.
app.use("/avatars", express.static(path.join(__dirname, "data", "avatars"), {
  maxAge: "365d",
  immutable: true,
  fallthrough: false,
}));

// HTML shells go out with content-hashed ?v= stylesheet URLs (CSS only — see
// src/lib/assetver.js for why JS can't ride along). The "/" route must sit
// ahead of express.static, or static's directory-index handling serves the
// raw index.html without versions first.
const shell = require("./src/lib/assetver").sendShell(path.join(__dirname, "public"));
app.get("/", (req, res) => shell(res, "index.html"));

// The app shell's stylesheets as ONE minified file (src/lib/cssbundle.js):
// six render-blocking requests became one, ~40% smaller. Versioned by the
// shell's ?v= like every other sheet — immutable when the hash is present,
// revalidated when it isn't (a direct load while editing).
const cssbundle = require("./src/lib/cssbundle");
app.get("/css/aurora.css", (req, res) => {
  const { css, hash } = cssbundle.get(path.join(__dirname, "public", "css"));
  res.setHeader("Content-Type", "text/css; charset=utf-8");
  res.setHeader("ETag", `"${hash}"`);
  res.setHeader("Cache-Control", req.query.v ? "public, max-age=31536000, immutable" : "no-cache");
  if (req.headers["if-none-match"] === `"${hash}"`) return res.status(304).end();
  // compressed once per version, not once per request (cssbundle.compressed);
  // the compression middleware sees Content-Encoding and leaves it alone
  const enc = req.headers["x-no-compression"] ? null : require("./src/lib/answermemo")._internals.pickEncoding(req.headers["accept-encoding"]);
  const packed = enc ? cssbundle.compressed(path.join(__dirname, "public", "css"), enc) : null;
  if (packed) {
    res.setHeader("Content-Encoding", enc);
    res.vary("Accept-Encoding");
    return res.send(packed);
  }
  res.send(css);
});

// Without this the SPA fallback answered robots.txt with the HTML shell,
// which crawlers (and Lighthouse) read as a broken robots file. Nothing is
// forbidden here: every page sits behind the profile door (or the sign-in
// wall), so a crawler that follows the shell finds no library data anyway.
// For an uptime monitor outside the house: 200 {ok, uptime, version}, no
// sign-in, no secrets (lib/health.js). Not under /api, so the sign-in wall
// never covers it.
app.get("/healthz", require("./src/lib/health").healthz);

app.get("/robots.txt", (req, res) => {
  res.type("text/plain").send("User-agent: *\nDisallow:\n");
});

app.get("/admin", (req, res) => {
  // The shell is just UI code (no data). It shows a password overlay on load
  // and makes NO admin API/WS calls until the password is entered; every one
  // of those is gated server-side (realtime.isAdmin). The password lives only
  // in page memory, so a refresh re-shows the prompt — nothing is remembered.
  res.sendFile(path.join(__dirname, "public", "admin", "index.html"), { headers: { "Cache-Control": "no-cache" } });
});

app.get("/web", (req, res) => shell(res, "browser.html"));

// The TV-pairing QR encodes this short path; it lands the phone in the SPA's
// confirm screen. A plain redirect so the QR stays small and the page gets
// the full app (sign-in included) for free.
// With no code — what the TV's "No camera handy? open {host}/link and type
// this code" sends a person to — it lands on the same screen's code field
// (#/pair): the old redirect went to "/#/pair/", which matched no route and
// dropped the phone on Home.
app.get("/link", (req, res) => {
  const code = String(req.query.code || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 12);
  res.redirect(code ? `/#/pair/${code}` : "/#/pair");
});

// The product page: every app there is, its current version, how to install
// it and what changed lately (src/lib/installpage.js). Public on purpose — a
// new TV or phone meets it before it can sign in — and it says nothing about
// the household: no library, no names, only the apps' versions. Its pictures
// are public/install/* (static, below).
const installpage = require("./src/lib/installpage");
app.get("/install", installpage.send("install.html"));
app.get("/install/changes", installpage.send("install-changes.html"));

// The Android TV build. /download is the one path a person has to remember:
// point a TV browser (or Downloader) at it and the install file starts coming
// down — no page, no button. Registered ahead of express.static so the old
// /aurora-tv.apk redirects here instead of being served directly; TVs already in
// the field have that URL baked into their update banner, and a 302 keeps them
// working without a rebuild.
const APK_PATH = path.join(__dirname, "public", "aurora-tv.apk");
app.get("/download", (req, res) => {
  res.download(APK_PATH, "aurora-tv.apk", (err) => {
    if (err && !res.headersSent) {
      res.status(404).type("text/plain").send("No Android TV build has been published yet.");
    }
  });
});
app.get("/aurora-tv.apk", (req, res) => res.redirect(302, "/download"));
// What the TVs are told is available — answered from the APK itself
// (lib/tvapp.js), not from the hand-written public/tv-version.json, so the
// version announced is always the version /download hands over. The file
// still supplies the release notes when it was written for this build. If
// the APK can't be parsed, the static file is served as before.
app.get("/tv-version.json", (req, res, next) => {
  let a = null;
  try { a = require("./src/lib/tvapp").announcement(); } catch {}
  if (!a) return next();
  res.setHeader("Cache-Control", "no-cache");
  if (a.none) return res.status(404).json({ error: "no Android TV build has been published" });
  res.json(a);
});

// The Android PHONE build, the same three doors as the TV's: /download/phone
// hands over public/aurora-phone.apk (open in every sign-in mode, like
// /download: a phone needs it before it can sign in, and it carries no
// personal data), /aurora-phone.apk points there, and /phone-version.json is
// answered from the APK itself with phone-version.json's notes when they were
// written for this build (lib/tvapp.js `phone`).
const PHONE_APK_PATH = path.join(__dirname, "public", "aurora-phone.apk");
app.get("/download/phone", (req, res) => {
  res.download(PHONE_APK_PATH, "aurora-phone.apk", (err) => {
    if (err && !res.headersSent) {
      res.status(404).type("text/plain").send("No Android phone build has been published yet.");
    }
  });
});
app.get("/aurora-phone.apk", (req, res) => res.redirect(302, "/download/phone"));
// Every release with a file, by its name in the one list (lib/releases.js):
// /download/tv/latest is the TV's APK as "Aurora-TV-<version>.apk",
// /download/phone/latest the phone's — what /install's Download tiles link
// to. Open in every sign-in mode like the two doors above (which stay as
// they are: TVs and Downloader know them). Their checksums are worked out a
// moment after start, so the page has them from its first visitor.
const releases = require("./src/lib/releases");
app.get("/download/:id/latest", releases.sendLatest());
setTimeout(() => releases.warm(), 3000).unref();
app.get("/phone-version.json", (req, res, next) => {
  let a = null;
  try { a = require("./src/lib/tvapp").phone.announcement(); } catch {}
  if (!a) return next();
  res.setHeader("Cache-Control", "no-cache");
  if (a.none) return res.status(404).json({ error: "no Android phone build has been published" });
  res.json(a);
});
// App Links: the statement that lets Android open this server's links in the
// phone app (lib/assetlinks.js — the fingerprint from the config, else from
// the published APK's own signature). Open in every sign-in mode: Android
// fetches it with no session.
app.get("/.well-known/assetlinks.json", require("./src/lib/assetlinks").handler);

// The website's modules: re-printed without comments, content-addressed and
// pre-compressed (src/lib/jsassets.js). /js/x.js?v=<its hash> is immutable;
// /js/x.js without one is what it always was — no-cache, an ETag, cheap 304s.
// A path it does not know falls through to the static mount below.
// (x.js.map: the way back to the file as written, for developer tools.)
app.get(/^\/js\/.+\.js(?:\.map)?$/, require("./src/lib/jsassets").serve(path.join(__dirname, "public")));

// Code revalidates on every load (cheap 304s) so updates land instantly;
// images can cache for a day. The one exception: a CSS request that carries
// the ?v= content hash the shells inject (assetver.js) is immutable — its
// URL changes whenever its content does, so it can never go stale.
app.use(
  express.static(path.join(__dirname, "public"), {
    setHeaders: (res, filePath) => {
      // tv-version.json is UPDATE METADATA — a day-old cached copy means the
      // TV's update banner lags a release by up to 24h (measured on the
      // Streamer: the device kept serving the previous versionName from HTTP
      // cache). It must always revalidate, like code.
      if (/\.css$/i.test(filePath) && /[?&]v=/.test((res.req && res.req.originalUrl) || "")) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      } else if (/\.(js|css|html)$/i.test(filePath) || /(tv|phone)-version\.json$/i.test(filePath)) {
        res.setHeader("Cache-Control", "no-cache");
      } else {
        res.setHeader("Cache-Control", "public, max-age=86400");
      }
    },
  })
);

// SPA fallback: any unknown non-API path serves the app shell. Unknown API and
// stream paths get a real 404 — clients expecting JSON must never parse HTML.
app.get("*", (req, res) => {
  if (/^\/(api|stream)\//.test(req.path)) {
    return res.status(404).json({ error: "Not found" });
  }
  shell(res, "index.html");
});

// Things that are not errors must not be logged as errors (they were, with a
// stack, by Express's default handler): a client that hung up while sending
// its request, and a cached picture swept between being chosen and being sent.
// Everything else goes on to the default handler unchanged.
const badBodySaid = { at: 0, n: 0 };
app.use((err, req, res, next) => {
  // a body over its limit, or one that is not the JSON it says it is: the
  // client's mistake — answered plainly, logged once a minute at most
  if (err && (err.type === "entity.too.large" || err.type === "entity.parse.failed" || err.type === "encoding.unsupported" || err.type === "charset.unsupported")) {
    badBodySaid.n++;
    if (Date.now() - badBodySaid.at > 60 * 1000) {
      badBodySaid.at = Date.now();
      console.warn(`[http] refused a request body (${err.type}) on ${req.method} ${req.path.split("/").slice(0, 3).join("/")} — ${badBodySaid.n} so far`);
    }
    if (!res.headersSent) res.status(err.type === "entity.too.large" ? 413 : 400).json({ error: err.type === "entity.too.large" ? "request body too large" : "request body is not valid JSON" });
    return;
  }
  if (err && (err.type === "request.aborted" || err.code === "ECONNABORTED" || err.code === "ECONNRESET")) {
    if (!res.headersSent) { try { res.status(400).end(); } catch {} }
    return;
  }
  if (err && err.code === "ENOENT" && /^\/(img|avatars)\//.test(req.path)) {
    if (!res.headersSent) res.status(404).end();
    return;
  }
  next(err);
});

realtime.attach(server);

// Stopping well (lib/shutdown.js): on a signal, or when the keeper asks,
// stores are flushed, live connections told to come back, answers in flight
// allowed to finish, helper processes ended — then exit. The download engine
// gets its tidy stop here too.
{
  const shutdown = require("./src/lib/shutdown");
  shutdown.install({ server });
  shutdown.register("download engine", () => { try { require("./src/media/aria2").shutdown(); } catch {} });
  shutdown.register("usage statistics", () => { try { require("./src/lib/tel").flush(); } catch {} });
  require("./src/lib/looplag").start();
}

// Library events -> clients
scanner.events.on("updated", () => realtime.libraryUpdated());
scanner.events.on("enriched", (info) => {
  // Only when the pass found something (new probes, or the first pass since
  // boot): the ten-minute rescan ends in "enriched" every time, and saying
  // "ask again" for it made every connected app refetch the library, its
  // state and Home six times an hour with nothing new.
  if (scanner.enrichedChanged(info)) realtime.libraryUpdated();
  // Now that embedded-subtitle info is known, queue OCR for bitmap-only videos
  for (const v of scanner.bitmapOnlyVideos()) ocr.enqueue(v.path, v.name);
  // …and read the language of the subtitle tracks nothing names off their
  // text, so the menu says "Spanish", not "Track 7" (media/sublang.js)
  for (const job of scanner.unnamedSubtitleWork()) require("./src/media/sublang").enqueue(job);
  // …and line sidecars up against the video's own text track, where it has
  // one (a provider's file timed for another release — media/subsync.js)
  for (const job of scanner.subtitleSyncWork()) require("./src/media/sublang").enqueue(job);
  // …and line every sidecar up with what is SAID in the film (Hebrew first;
  // media/subaudio.js — applied only when confident, embedded tracks scored only)
  for (const job of scanner.audioSyncWork()) require("./src/media/subaudio").enqueue(job);
});
// What the background passes learn (a subtitle's language, its timing
// against the audio, an OCR'd track) reaches the library through ONE rescan
// for a burst — and, from the background, at most one every
// BG_RESCAN_GAP_MS: a pass over two hundred files finishes one every few
// seconds, and each of those used to set off a whole rescan (and every
// connected app asking for the library again) three seconds later. Somebody
// waiting (the Resync button, Undo) gets theirs at once.
const BG_RESCAN_GAP_MS = 30 * 1000;
const bgRescan = (() => {
  let timer = null;
  let lastAt = 0;
  let waiters = [];
  const run = () => {
    timer = null;
    lastAt = Date.now();
    const these = waiters;
    waiters = [];
    // (a build that fails keeps the library it had — scanner.js build — and
    // whoever waits is still told: the players reload what they have)
    scanner.scanAsync().catch(() => scanner.scan()).catch((e) => {
      console.warn(`[scan] the rescan failed: ${(e && e.message) || e} — the library keeps what it had`);
    }).then(() => {
      realtime.libraryUpdated();
      for (const fn of these) { try { fn(); } catch {} }
    });
  };
  // after(fn): called once the rescan that includes this news is done
  return ({ now = false, after = null } = {}) => {
    if (after && !waiters.includes(after)) waiters.push(after);
    if (now) {
      if (timer) { clearTimeout(timer); timer = null; }
      return run();
    }
    if (timer) return;
    const wait = Math.max(3000, lastAt + BG_RESCAN_GAP_MS - Date.now());
    timer = setTimeout(run, wait);
    timer.unref?.();
  };
})();
// A subtitle was lined up with the audio (the Resync button or the
// background): the library learns the new timing verdicts and ★, and the
// players watching that title hear about it — they reload the track, and may
// switch to the ★ one (see the players).
{
  const touched = new Map(); // video -> source
  const tell = () => {
    const these = [...touched];
    touched.clear();
    for (const [v, source] of these) {
      const id = scanner.idForPath(v);
      if (id) realtime.broadcastAll({ type: "subtitle_sync", id, source });
    }
  };
  require("./src/media/subaudio").events.on("synced", ({ video, source }) => {
    touched.set(video, source);
    bgRescan({ now: source === "resync" || source === "undo", after: tell });
  });
  // A Hebrew track was translated for a title that had none (media/subai.js):
  // the library lists it, and the players watching that title add it.
  require("./src/media/subai").events.on("ready", ({ video }) => {
    touched.set(video, "ai");
    bgRescan({ now: true, after: tell });
  });
}
// A file's tracks were just named from their text: the library learns the names.
require("./src/media/sublang").events.on("detected", () => bgRescan());

// Online metadata (genres, synopsis, art) fills in after each scan
scanner.events.on("scanned", () => online.enrich(scanner.allItems()));
// IMDb ids + Cinemeta metadata for what is on disk, so a detail page never
// waits on a provider for a title we already have.
require("./src/media/librarywarm");
// Intros and credits, detected from the files themselves (chapters, then
// audio that repeats across a season) — the skip button and Up Next timing.
require("./src/media/introdetect");
// The progress bar's preview pictures: made when a title lands, and for the
// rest of the library in the quiet hours (media/scrubsprites.js).
require("./src/media/scrubsprites").start();
// The daily round: what came from the outside world is asked again so it
// stays current — skip intro / recap / credits (Up next) timestamps for the
// library and for recently streamed episodes, and library metadata + art.
// (Episode lists and catalogue rows already expire on their own, 6–24h.)
{
  const daily = require("./src/lib/daily");
  daily.register("skip-timestamps", () => require("./src/media/introdetect").refreshFromDatabases());
  daily.register("library-metadata", () => online.refresh(scanner.allItems()));
  // One verified snapshot a day of what cannot be rebuilt — profiles, watch
  // state, sign-ins, settings, config (lib/backup.js; restore steps there).
  daily.register("backup", () => require("./src/lib/backup").runDaily());
  // …and once a week the newest snapshot is proved restorable: unpacked into
  // a temporary folder, read as the server would read it, counted, removed.
  daily.register("backup-drill", () => require("./src/lib/backup").drillIfDue());
  // The copies My List downloads fetched (that feature is gone since
  // 2026-10-26) go stale, then leave, when nobody watches them
  // (media/mylistdl.js has the rules). Nothing new is ever fetched here.
  daily.register("my-list-downloads", () => require("./src/media/mylistdl").daily());
  // household recommendations older than 90 days, or from / to a profile that is gone
  daily.register("household-recs", () => require("./src/media/household").instance().daily());
  // The recommender's knowledge of titles (media/recs): what people watched,
  // the catalogue they browse, and a bounded step along what each person
  // likes — so Home is not limited to this week's trending. TMDB only, free,
  // counted and capped (recs/index.js BUDGET); without a key it still learns
  // the catalogue's own genres and plots.
  daily.register("recommendations", () => require("./src/media/recs").sync());
  // The Calendar's dates (media/calendar.js): every title on anyone's
  // calendar — My List, followed and watched shows — has its episode list
  // and release dates asked again (a show quiet for half a year: weekly).
  daily.register("calendar", () => require("./src/media/calendar").refresh());
  daily.start();
}
// Search: the well-known titles (the catalogue's popularity list, kept on
// disk and refreshed weekly, off the request path — media/wellknown.js), and
// the search index built once before anyone types.
require("./src/media/wellknown").start();
// …and their official Hebrew names (TMDB he-IL, a round every half hour
// through the recommender's paced TMDB door until all are known — media/hetitles.js)
require("./src/media/hetitles").start();
{
  const t = setTimeout(() => require("./src/media/search").warm(), 20 * 1000);
  t.unref?.();
}
// The recommender reads its index into memory a little after boot and again
// after each scan (a no-op when nothing changed). No network; until the first
// build finishes Home falls back to the older taste model.
{
  const warmRecs = () => require("./src/media/recs").warm().catch(() => {});
  const t = setTimeout(warmRecs, 15 * 1000);
  t.unref?.();
  scanner.events.on("scanned", warmRecs);
}
// Followed shows: new episodes download by themselves when they air.
require("./src/media/follows").start();
// Overnight: the next episodes downloaded ahead, and at quiet hours made
// playable without a live conversion for the devices that need it
// (media/overnight.js — Admin → Downloads → Overnight).
require("./src/media/overnight").start();
require("./src/lib/watchdog").start();
require("./src/lib/healer").start();
// Health alerts: disk, ffmpeg, the download engine, backup freshness, crash
// loops — told to the admin (ntfy / Telegram) once, and again when they
// clear; plus the dead-man's-switch ping when "healthPingUrl" is set.
require("./src/lib/health").start();
// Storage drives (lib/drives): which drives there are, how full and how fast,
// and — for a network drive — whether it answers (asked in a child process
// with a deadline; a hung NFS mount never holds the server).
require("./src/lib/drives").start();
// …and, when the admin has switched it on, a copy of the household's data on
// each of those drives once a day (lib/drivecopies.js; never while someone watches).
require("./src/lib/drivecopies").start();
// A store that could not be read at boot was restored from a good copy, or
// put in safe mode (lib/jsonstore.js): say each such event ONCE, through the
// health alerts (the log, ntfy / Telegram, the admin page).
{
  const health = require("./src/lib/health");
  require("./src/lib/jsonstore").announceRecoveries((r, sentence) => {
    health.raise(`store:${r.store}`, r.safeMode ? "critical" : "warn", sentence, "Data safety");
  });
}
online.events.on("updated", () => {
  scanner.scanAsync().catch(() => scanner.scan()).then(() => realtime.libraryUpdated());
});

ocr.events.on("job", (job) => {
  if (job.status === "done") bgRescan(); // pick up the new .srt
  realtime.broadcastAll({ type: "subtitle_ocr", ...job });
});

// Resume any downloads that were mid-flight when the server last stopped.
// With "torrents": false nothing is resumed: the queue is left exactly as it
// was on disk, for the day torrents are switched back on.
if (require("./src/lib/torrentgate").enabled()) require("./src/media/downloads").resume();

// Sign-in rollout (prompt 10, account = profile): nothing to migrate at boot
// — profiles ARE the accounts; people attach their sign-in by claiming. Just
// say which mode we woke up in.
console.log(`[auth] mode=${require("./src/lib/authmode").get()}`);

// Kids profiles judge a title by the STRICTEST rating any board gave it. The
// ratings kept from before that rule (one country's label) are asked about
// again here, in the background, when the house has a kids profile — until
// then the gate falls back to the label, so nothing disappears meanwhile.
setTimeout(() => {
  try {
    if (require("./src/profiles").list().some((p) => p.kids)) require("./src/media/discover").refreshCertificates();
  } catch {}
}, 20000).unref();

// The library: what the last run saw, at once — the index built from the
// walk it saved (media/scanner.js boot(): no folder is read before the port
// is listening). Then, once listening, the folders are read in a worker
// thread and the index follows what is on disk now. With nothing saved (a
// first start) library requests wait for that first walk (libraryReady below).
scanner.boot();
// Periodic rescan: the walk off the event loop (media/scanworker.js)
setInterval(() => {
  scanner.scanAsync().catch((e) => { console.warn(`[scan] rescan failed: ${(e && e.message) || e}`); }).then(() => scanner.enrich());
}, config.SCAN_INTERVAL_MS);

const lanAddress = () => {
  // Adapter names that are VPN tunnels or virtual bridges, not the real LAN.
  // The "Network" URL must point at an interface a TV/phone can actually reach
  // — an idle-but-"Up" VPN adapter (e.g. a stale NordLynx 10.x) would otherwise
  // win the naive "first 10.* wins" pick and advertise a dead address.
  const SKIP = /nord|hamachi|radmin|tailscale|wireguard|openvpn|vethernet|vmware|virtualbox|loopback|wsl|hyper-?v/i;
  const isPrivate = (a) =>
    a.startsWith("192.168.") ||
    a.startsWith("10.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(a);

  const named = [];
  for (const [name, ifaces] of Object.entries(os.networkInterfaces())) {
    for (const iface of ifaces || []) {
      if (iface.family === "IPv4" && !iface.internal) named.push({ name, address: iface.address });
    }
  }
  const real = named.filter((c) => !SKIP.test(c.name));
  // Prefer a real (non-VPN) private-LAN address, then any real address, then
  // fall back to anything rather than nothing.
  return (
    (real.find((c) => isPrivate(c.address)) || real[0] || {}).address ||
    (named.find((c) => isPrivate(c.address)) || named[0] || {}).address ||
    "localhost"
  );
};

// The queue of connections waiting to be accepted. Node's default (511)
// overflowed when 500 devices each opened three connections in the same
// instant after a library change: 2,168 of them were refused at the socket
// (measured). 4096 is taken as far as the OS allows: on Linux up to
// net.core.somaxconn; a desktop Windows caps it at about 200 whatever is
// asked for (measured — there the cure is the clients not arriving together).
server.listen({ port: config.PORT, backlog: 4096 }, () => {
  // Now that we OWN the port, clear last-run's transcode stumps. Deferred to
  // here (not module load) so a stale/second instance that loses the bind race
  // can't delete this live instance's in-progress transcodes. Synchronous, so
  // it finishes before any HTTP request handler runs.
  try { require("./src/media/remux").bootSweep(); } catch {}
  // what kind of disk each library root is (lib/disktype.js — asked once, in
  // the background, so the first viewer already gets the right read pattern)
  try {
    const dt = require("./src/lib/disktype");
    for (const root of [...(config.LIBRARIES.movies || []), ...(config.LIBRARIES.shows || [])]) {
      try { dt.kindFor(root, require("fs").statSync(root).dev); } catch {}
    }
  } catch {}
  // the jit cache: what idle jobs kept, bounded (media/jit.js sweepDisk)
  try { require("./src/media/jit").bootSweep(); } catch {}
  try { require("./src/media/torrent-transcode").bootSweep(); } catch {}
  // the torrent engine's code, read at a quiet moment instead of at the first
  // torrent played (media/torrent.js preload)
  try { require("./src/media/torrent").preload(); } catch {}
  // How many viewers this machine may encode for at once: worked out from
  // its CPU and its measured encode speed (media/encbudget.js), from here on.
  try { require("./src/media/encbudget").start(); } catch {}
  // What the graphics card can encode, found out once (media/hwenc.js —
  // a few seconds below normal priority, 40 s in; used where it is measured
  // better — hwEncode "auto", the default).
  try { require("./src/media/hwenc").start(); } catch {}
  // What this machine gives the server (lib/resources.js): on Linux, the
  // open-file limit sets how many connections are accepted (past it a new
  // one is refused, and the process keeps handles for its own files); and
  // whatever is not right — an old Node, a low limit, a refused setting — is
  // said once here and stays on the admin's Health card.
  try {
    const resources = require("./src/lib/resources");
    const maxConn = resources.applyToServer(server);
    if (maxConn) console.log(`[resources] accepting up to ${maxConn} connections (open-file limit ${resources.fdLimit().soft})`);
    resources.announce();
  } catch {}
  // Remember which commit this process actually runs — the admin's update
  // card compares it against HEAD on disk to say "restart to apply".
  try { require("./src/lib/updatecheck").captureBoot(); } catch {}
  // Tell the keeper (when there is one) that the port is ours: from here on
  // it probes /healthz, and a server that stops answering is restarted.
  // This process now owns data/: no other process (a test, a tool, a second
  // copy) may write the household's files while it runs (lib/jsonstore.js).
  try { require("./src/lib/jsonstore").claimOwnership(config.DATA_DIR); } catch (e) { console.error("[store]", e.message); }
  // one-time tidy-ups of the stores, done by the server only
  try { require("./src/profiles").bootMaintenance(); } catch (e) { console.error("[profiles] boot maintenance:", e.message); }
  // admin "Add your own file": link downloads go on, uploads wait for their page (media/uploads.js)
  setTimeout(() => { require("./src/media/uploads").resume().catch((e) => console.warn("[upload] resume:", e && e.message)); }, 3000).unref();
  require("./src/lib/supervisor").tell({ type: "listening", port: config.PORT, pid: process.pid });

  // The website's modules re-printed now, off the event loop, instead of
  // on the first page load (lib/jsassets.js warm).
  try { require("./src/lib/jsassets").warm(path.join(__dirname, "public")).catch(() => {}); } catch {}
  // The curated franchise list (165 small files), read now with the reads
  // off the event loop, instead of synchronously by the first Home after a
  // start (media/franchises warm: 3.3 s of the loop on a busy Windows box).
  setTimeout(() => { try { require("./src/media/franchises").warm(); } catch {} }, 5000).unref();
  // The code the apps' first requests load (lib/warmup.js), one module at a
  // time from 30 s on, instead of on the spot by the first visitor of each.
  try { require("./src/lib/warmup").warm(); } catch {}
  // The first walk of the folders, now that the port is ours.
  const fromSaved = !!scanner.index.scannedAt;
  scanner.scanAsync({ force: true })
    .catch((e) => { console.warn(`[scan] first walk failed (${(e && e.message) || e}); reading the folders here`); scanner.scan(); })
    .then(() => {
      scanner.enrich();
      if (!fromSaved) console.log(`[scan] library: ${scanner.index.movies.length} movies, ${scanner.index.shows.length} shows`);
    });
  const { movies, shows } = scanner.index;
  const network = lanAddress();
  console.log("");
  console.log("  ⌘ Aurora is running");
  console.log("");
  console.log(`    Local    http://localhost:${config.PORT}`);
  console.log(`    Network  http://${network}:${config.PORT}`);
  console.log(`    Admin    http://localhost:${config.PORT}/admin`);
  console.log("");
  console.log(fromSaved ? `    Library  ${movies.length} movies, ${shows.length} shows` : "    Library  being read");
  console.log(`    ffmpeg   ${config.ffmpegAvailable ? "ok" : "MISSING - no embedded subtitles"}`);
  console.log(`    auto-OCR ${config.ocrAvailable ? "ok" : "unavailable (needs python + tesseract)"}`);
  console.log("");
  if (!config.ADMIN_PASSWORD) {
    console.warn(
      "    ⚠ No admin password set — /admin is disabled. Set AURORA_ADMIN_PASSWORD in .env (see .env.example)."
    );
  }
  // Aurora's APIs assume a trusted LAN. A non-private "Network" address means
  // this box may be reachable from the internet — say so loudly.
  const isPrivateIp = (a) =>
    a.startsWith("192.168.") || a.startsWith("10.") || /^172\.(1[6-9]|2\d|3[01])\./.test(a) ||
    a === "localhost";
  if (!isPrivateIp(network)) {
    console.warn(
      require("./src/lib/authmode").get() === "closed"
        ? `    ${network} is not a private LAN address — sign-in is required for everything (auth mode "closed").`
        : `    ⚠ ${network} is not a private LAN address and sign-in is not required for everything (auth mode "${require("./src/lib/authmode").get()}") — set it to "closed" or keep inbound connections firewalled.`
    );
  }
  if (!config.ADMIN_PASSWORD || !isPrivateIp(network)) console.log("");
});
