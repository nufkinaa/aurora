// Aurora - personal streaming platform. Boot: config, library, HTTP + WebSocket,
// then the background passes.
// The log buffer FIRST: it patches console, and anything logged before it never
// reaches the admin's log view.
require("./src/lib/logbuffer");

const os = require("os");
const path = require("path");

const config = require("./src/config");

// The port next, before the seconds that reading the library and the stores takes: who
// comes meanwhile (every device, after a restart) waits in the kernel's queue and is
// answered the moment the server is up, instead of being refused and trying again
// seconds later. Nothing is answered early: "listening", accepting and requests all
// wait for the end of this file, which runs in one go.
// Keep-alive, header and request timeouts: lib/httplimits.js has the numbers and why.
let app = null;
const newServer = () => require("./src/lib/httplimits").createServer((req, res) => app(req, res), config.HTTP);
// Connections waiting to be accepted. Node's default (511) overflows when hundreds
// of devices reconnect at the same instant after a library change (500 devices:
// 2,168 refused). The OS caps it: net.core.somaxconn on Linux, about 200 on desktop
// Windows.
const AT = { port: config.PORT, backlog: 4096 };
let server = newServer();
// (after a restart the keeper holds the port, so nobody is refused, and hands it to
// supervisor.listen at the end of this file)
if (process.env.AURORA_KEEPS_PORT !== "kept") {
  server.on("error", () => {}).listen(AT);
  // (the server before us may still be on its way out: asked for again there too)
  if (!server.listening) server = newServer();
}
// Failing to bind must end the process, and this listener must be registered FIRST:
// realtime.attach's WebSocketServer re-emits server errors on the wss, which has no
// error listener, so it throws and later listeners never run. The keep-alive guard
// below would swallow that throw and leave a server without a port, while an older
// instance goes on answering.
server.on("error", (err) => {
  console.error("[fatal] server failed to listen:", err && err.message ? err.message : err);
  process.exit(1);
});

const express = require("express");
// A restore the admin asked for (lib/restoreboot.js) is put in place NOW, before any
// store reads its file.
require("./src/lib/restoreboot").applyPendingSync({ dataDir: config.DATA_DIR, backupDir: config.BACKUP_DIR, version: (() => { try { return require("./package.json").version; } catch { return null; } })() });
const scanner = require("./src/media/scanner");
const ocr = require("./src/media/ocr");
const online = require("./src/media/online");
const realtime = require("./src/realtime");
const { isPrivate } = require("./src/lib/netaddr");
const lanaddr = require("./src/lib/lanaddr");

// The server survives library-internal throws: WebTorrent parses data from untrusted
// peers and can throw from deep async callbacks. Log and carry on.
// A web peer dropping its data channel makes webrtc-polyfill dispatch an 'error'
// nobody listens for, which Node escalates to an uncaught exception. It is benign
// and frequent (dozens a session), so it is counted, not printed with a stack.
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

// pm2 preloads its own listeners before server.js, which print every uncaught
// exception, dropped web peers included. Listeners that were here before ours are
// re-registered behind the same benign filter; anything else still reaches them.
// Outside pm2 there are none.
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

// …but not a throw of this file itself, before its last line (one module could not be
// read: a virus scanner held it, an update was half way). That left a process without a
// port, alive for whoever watches it: the keeper waited ten minutes, pm2 for ever.
// (Until that line it is not `loaded`. What a timer or a socket throws right after it is
// survived like any other.)
process.on("uncaughtException", (err) => {
  if (isDroppedWebPeer(err)) return noteDroppedWebPeer();
  console.error("[uncaughtException]", err && err.stack ? err.stack : err);
  if (!module.loaded) process.exit(1);
});
process.on("unhandledRejection", (reason) => {
  if (isDroppedWebPeer(reason)) return noteDroppedWebPeer();
  console.error("[unhandledRejection]", reason);
});

// Sweep torrent staging left by previous runs (file locks on Windows, killed
// processes): it can grow to tens of GB. Entries younger than 6 h stay. Before any
// torrent client exists, so nothing is locked. (WebTorrent's store, for streaming. The
// downloads' own staging is the healer's, who knows what the queue still wants: what waits
// for tomorrow or for room on the disk has not been touched for days, checkStaging.)
{
  const fs = require("fs");
  const cutoff = Date.now() - 6 * 3600 * 1000;
  let freed = 0;
  const stage = path.join(os.tmpdir(), "webtorrent");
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
  if (freed) console.log(`[boot] swept ${freed} stale torrent staging entries`);
}

app = express();
// What is sent as it lies on disk goes out through buffers that are used again (lib/filebytes.js).
require("./src/lib/sendfilms").install();
// A route that fails after its first await is answered too (lib/answered.js).
require("./src/lib/answered").install();
// (anything else, and Express answers an error with its stack: folders and code)
app.set("env", "production");

// While the server is stopping (lib/shutdown.js) every answer closes its
// connection, so a keep-alive client's next request reaches the new process.
app.use(require("./src/lib/shutdown").middleware);

// Requests per route group, time to first byte, the slow-request line
// (lib/metrics.js — read at /api/admin/metrics and on Server → Health).
app.use(require("./src/lib/metrics").middleware);

// The server's own share of each answer, as the standard Server-Timing header
// (lib/servertiming.js), so a slow start can be put down to the server, the line or
// the player. public/js/net.js takes it off the round trip when it measures the line
// by pictures.
app.use(["/api", "/stream", "/img"], require("./src/lib/servertiming").middleware);

// Streams tell a reverse proxy in front not to buffer them (nginx: it would
// read a whole film into its own temp files — lib/nobuffer.js).
app.use(require("./src/lib/nobuffer").middleware);

// JSON bodies: 100 kB everywhere (the biggest real one, a usage batch, is a few kB),
// 16 kB for sign-in. A body too big or not JSON is answered 413 / 400 in one quiet
// line.
{
  const jsonDefault = express.json({ limit: "100kb" });
  const jsonSmall = express.json({ limit: "16kb" });
  app.use((req, res, next) => (req.path.startsWith("/api/auth/") ? jsonSmall : jsonDefault)(req, res, next));
}

// A stand-in for Google's sign-in pages, on PRIVATE TEST INSTANCES ONLY:
// lib/googlemock.js lists the conditions, every one of which a real server fails.
if (require("./src/lib/googlemock").active()) app.use(require("./src/lib/googlemock").router());

// Compress text (/api/home goes from about 1 MB to 175 kB). An allow-list, not
// `compression`'s default filter: video, HLS segments and the APK must stream
// untouched (lib/compressible.js).
const compression = require("compression");
const zlib = require("zlib");
app.use(
  compression({
    threshold: 1024, // below ~1 KB the header is most of the packet
    // Brotli's default quality 4 loses to gzip on the stylesheets; 6 beats it, 9 costs
    // 4x the CPU for 2 % more.
    brotli: { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 } },
    filter: require("./src/lib/compressible").filter,
  })
);

// IP bans apply to HTTP too
app.use((req, res, next) => {
  if (realtime.bans.data[realtime.clientIp(req)]) return res.status(403).send("Banned");
  next();
});

// AirPlay links (/air/<token>/stream/…), the address an Apple TV fetches a film from
// with no credential of its own. A good link becomes a request for that one title's
// stream, marked req.air and stripped of every credential; a bad one is refused
// here. BEFORE the wall, which lets a marked request through (lib/airtoken.js).
app.use(require("./src/lib/airtoken").middleware);

// authMode "closed" is the login wall: every data and stream route needs a session,
// or anyone who finds the port has the catalogue and the videos. The holes are an
// explicit allow-list. Admin surfaces check their own password, and the static shell
// stays open (the login screen needs it). The mode is read PER REQUEST: the admin
// panel changes it live.
{
  const authz = require("./src/lib/authz");
  const authmode = require("./src/lib/authmode");
  // exact paths (or the /api/auth/ subtree): prefix matching would let a future
  // /api/me-something through unnoticed. `usage` is open so that a refused device can
  // still report errors (routes/usage.js keeps nothing else from it).
  const OPEN_PATHS = /^\/api\/(ping|me|server-info|usage)$|^\/api\/auth\//;
  // What serves DATA (lib/resetgate.js). Not gated on purpose: the app shell, the
  // /admin shell (its APIs gate themselves), the app installers (a device needs one
  // before it can sign in) and /.well-known/assetlinks.json (Android reads it with no
  // session).
  const { GATED } = require("./src/lib/resetgate");
  // bounded: the key is the start of any refused path, which a client with no session chooses
  const wallSaid = require("./src/lib/sayonce").sayOnce({ max: 500, windowMs: 60 * 1000 });
  app.use((req, res, next) => {
    if (authmode.get() !== "closed") return next();
    if (!GATED(req.path)) return next();
    if (OPEN_PATHS.test(req.path)) return next();
    // an AirPlay link, checked above: one title's stream, as the session that asked for it
    if (req.air) return next();
    if (authz.sessionFor(req)) return next();
    if (realtime.isAdmin(req)) return next();
    if (require("./src/lib/internalpass").ok(req)) return next(); // the server's own ffmpeg reading a stream
    // Which credential a refused request carried (never its value), one line per path
    // prefix a minute: a TV without pictures is otherwise a silent wall.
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

// A forced password reset, and "signed out by the admin", in EVERY sign-in mode
// (lib/resetgate.js). After the wall, ahead of every router.
app.use(require("./src/lib/resetgate").middleware);

// Per-client rate limits on what asks an outside provider or burns CPU
// (lib/ratelimit.js). After the wall and the reset gate: a signed-in device is
// counted by its session, anyone else by address.
app.use(require("./src/lib/ratelimit").middleware);
// how long the heavy endpoints take to answer (lib/tel/timings.js)
app.use(require("./src/lib/tel/timings").middleware);
// On a first start (no saved library yet) what needs the library waits for the first
// walk, 20 s at most, instead of answering from an empty one.
app.use(scanner.libraryReady);
// Blur-up placeholders ride along on JSON answers for clients that ask (lib/blurup.js).
app.use(require("./src/lib/blurup").middleware);
// The pictures of an answer are fetched as it leaves (media/artahead.js).
app.use(require("./src/media/artahead").middleware);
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
app.use(require("./src/routes/discover"));
app.use(require("./src/routes/torrent"));
app.use(require("./src/routes/downloads"));
app.use(require("./src/routes/replace")); // "Problem with this copy? → Get another version" (media/replace.js)
app.use(require("./src/routes/subtitles"));
app.use(require("./src/routes/reports"));
app.use(require("./src/routes/usage"));
app.use(require("./src/routes/nextep"));
app.use(require("./src/routes/franchises")); // franchise order: the title page's "Part of …", the franchise page, the end card's next film (media/franchises)
app.use(require("./src/routes/avcaps")); // what a device can play, and how a title plays on it
// Clipwave, the clip-making app, reads the library through /clipwave/v1 with a key the admin makes.
app.use(require("./src/routes/clipwave"));
app.use(require("./src/routes/nettune"));

// Processed profile avatars (re-encoded 256px JPEGs — see routes/profiles.js).
// Immutable long-cache is safe: re-uploads change the ?v the clients use.
app.use("/avatars", express.static(path.join(config.DATA_DIR, "avatars"), {
  maxAge: "365d",
  immutable: true,
  fallthrough: false,
}));

// HTML shells carry content-hashed ?v= stylesheet URLs (lib/assetver.js). "/" must
// sit ahead of express.static, whose directory index would serve the raw index.html.
const shell = require("./src/lib/assetver").sendShell(path.join(__dirname, "public"));
app.get("/", (req, res) => shell(res, "index.html"));

// The app shell's stylesheets as ONE minified file (lib/cssbundle.js), so one
// request blocks the first paint instead of six. Immutable with the shell's ?v=,
// revalidated without it.
const cssbundle = require("./src/lib/cssbundle");
app.get("/css/aurora.css", (req, res) => {
  const { css, hash } = cssbundle.get(path.join(__dirname, "public", "css"));
  res.setHeader("Content-Type", "text/css; charset=utf-8");
  res.setHeader("ETag", `"${hash}"`);
  res.setHeader("Cache-Control", req.query.v === hash ? "public, max-age=31536000, immutable" : "no-cache");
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

// robots.txt: without a route the SPA fallback answers it with the HTML shell.
// Nothing is forbidden: every page is behind the profile door or the sign-in wall.
// /healthz is for an uptime monitor: 200 {ok, uptime, version}, no secrets
// (lib/health.js). Not under /api, so the sign-in wall never covers it.
app.get("/healthz", require("./src/lib/health").healthz);

app.get("/robots.txt", (req, res) => {
  res.type("text/plain").send("User-agent: *\nDisallow:\n");
});

app.get("/admin", (req, res) => {
  // The shell is only UI code. It asks for the password and calls no admin API before
  // it has one; every one of those is gated here (realtime.isAdmin). The password
  // lives in page memory only.
  res.sendFile(path.join(__dirname, "public", "admin", "index.html"), { headers: { "Cache-Control": "no-cache" } });
});

// The short address in the TV-pairing QR: lands the phone on the website's confirm
// screen. Without a code (typed from the TV's screen) it lands on the same screen's
// code field, #/pair.
app.get("/link", (req, res) => {
  const code = String(req.query.code || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 12);
  res.redirect(code ? `/#/pair/${code}` : "/#/pair");
});

// "Get Aurora" (lib/installpage.js): the app for the device that asks. Public (a new
// device meets it before it can sign in), and it says nothing about the household.
const installpage = require("./src/lib/installpage");
app.get("/install", installpage.send("install.html"));
app.get("/install/changes", installpage.send("install-changes.html"));

// The Android TV build. /download is the one address a person has to remember: the
// file starts coming down, no page. Ahead of express.static so that /aurora-tv.apk,
// which older TV apps have built in, redirects here.
const releases = require("./src/lib/releases");
const APK_PATH = path.join(__dirname, "public", "aurora-tv.apk");
app.get("/download", (req, res) => {
  res.download(APK_PATH, "aurora-tv.apk", releases.notSent(res, "No Android TV build has been published yet."));
});
app.get("/aurora-tv.apk", (req, res) => res.redirect(302, "/download"));
// What the TVs are told is available, read from the APK itself (lib/tvapp.js) so
// that it is always the version /download hands over. public/tv-version.json only
// adds the release notes, and is served as it is when the APK cannot be read.
app.get("/tv-version.json", (req, res, next) => {
  let a = null;
  try { a = require("./src/lib/tvapp").announcement(); } catch {}
  if (!a) return next();
  res.setHeader("Cache-Control", "no-cache");
  if (a.none) return res.status(404).json({ error: "no Android TV build has been published" });
  res.json(a);
});

// The Android PHONE build, the same three doors: /download/phone hands over
// public/aurora-phone.apk, /aurora-phone.apk points there, /phone-version.json is
// answered from the APK. Open in every sign-in mode.
const PHONE_APK_PATH = path.join(__dirname, "public", "aurora-phone.apk");
app.get("/download/phone", (req, res) => {
  res.download(PHONE_APK_PATH, "aurora-phone.apk", releases.notSent(res, "No Android phone build has been published yet."));
});
app.get("/aurora-phone.apk", (req, res) => res.redirect(302, "/download/phone"));
// What Android compiles while it installs one of them (UpdateProfile.kt asks right after the APK).
for (const [at, which] of [["/download/profile", "tv"], ["/download/phone/profile", "phone"]]) {
  app.get(at, (req, res) => {
    const file = require("./src/lib/tvapp")[which].profile();
    if (!file) return res.sendStatus(404);
    res.sendFile(file, { headers: { "Cache-Control": "no-cache", "Content-Type": "application/octet-stream" } });
  });
}
// Every release that has a file, by its name in lib/releases.js: what /install's
// buttons link to ("Aurora-TV-<version>.apk"). Open in every sign-in mode. Checksums
// are worked out just after start, so the page has them for its first visitor.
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
// App Links: lets Android open this server's links in the phone app
// (lib/assetlinks.js). Android fetches it with no session.
app.get("/.well-known/assetlinks.json", require("./src/lib/assetlinks").handler);

// The website's modules without comments, content-addressed and pre-compressed
// (lib/jsassets.js): immutable with ?v=<hash>, no-cache + ETag without. An unknown
// path falls through to the static mount. x.js.map leads developer tools back to the
// file as written.
app.get(/^\/js\/[^/]+\.pack\.js$/, require("./src/lib/jspacks").serve(path.join(__dirname, "public"), require("./src/lib/assetver").BOOT_ENTRIES));
app.get(/^\/js\/.+\.js(?:\.map)?$/, require("./src/lib/jsassets").serve(path.join(__dirname, "public")));

// Code revalidates on every load so updates land at once; images cache for a day. A
// face asked for with a ?v=, and a stylesheet with its own content hash, is immutable.
app.use(
  express.static(path.join(__dirname, "public"), {
    setHeaders: (res, filePath) => {
      // A typeface that changes gets another file name, so it is immutable too. The
      // version files must always revalidate, or a TV hears of a release a day late.
      const v = res.req && res.req.query && res.req.query.v;
      if (/\.woff2$/i.test(filePath) || (v && (/[\\/]faces[\\/]/i.test(filePath) || (/\.css$/i.test(filePath) && v === require("./src/lib/assetver").versionFor(filePath))))) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      } else if (/\.(js|css|html)$/i.test(filePath) || /(tv|phone)-version\.json$/i.test(filePath)) {
        res.setHeader("Cache-Control", "no-cache");
      } else {
        res.setHeader("Cache-Control", "public, max-age=86400");
      }
    },
  })
);

// SPA fallback: any unknown non-API path serves the app shell. Unknown API, stream
// and code paths get a real 404: who expects JSON or a script must never get HTML.
app.get("*", (req, res) => {
  if (/^\/(api|stream|js|css)\//.test(req.path)) {
    return res.status(404).json({ error: "Not found" });
  }
  shell(res, "index.html");
});

// Not errors, so not logged as such: a client that hung up while sending its request,
// an address that cannot be read, and a cached picture swept between being chosen and
// being sent. The rest goes on to Express's default handler.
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
  // (URIError: an address no browser writes, "/%c0%ae")
  if (err && (err instanceof URIError || err.type === "request.aborted" || err.code === "ECONNABORTED" || err.code === "ECONNRESET")) {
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
server.on("connection", require("./src/lib/linespeed").meter); // (what people are sent over the internet)

// Stopping well, on a signal or when the keeper asks (lib/shutdown.js). (The download
// engine's own tidy stop: media/aria2.js.)
{
  const shutdown = require("./src/lib/shutdown");
  shutdown.install({ server });
  shutdown.register("usage statistics", () => { try { require("./src/lib/tel").flush(); } catch {} });
  require("./src/lib/looplag").start();
}

// Library events -> clients
scanner.events.on("updated", () => realtime.libraryUpdated());
scanner.events.on("enriched", async (info) => {
  // Only when there is something new: every ten-minute rescan ends in "enriched", and each
  // "ask again" makes every connected app refetch the library, its state and Home.
  if (scanner.enrichedChanged(info)) realtime.libraryUpdated();
  const { work } = scanner;
  const sublang = require("./src/media/sublang");
  const subaudio = require("./src/media/subaudio");
  // Now that embedded-subtitle info is known, queue OCR for bitmap-only videos
  for (const v of await work.ocr()) ocr.enqueue(v.path, v.name);
  // …and read the language of the subtitle tracks nothing names off their
  // text, so the menu says "Spanish", not "Track 7" (media/sublang.js)
  for (const job of await work.language()) sublang.enqueue(job);
  // …and line sidecars up against the video's own text track, where it has
  // one (a provider's file timed for another release — media/subsync.js)
  for (const job of await work.subtitleSync()) sublang.enqueue(job);
  // …and line every sidecar up with what is SAID in the film (Hebrew first;
  // media/subaudio.js — applied only when confident, embedded tracks scored only)
  for (const job of await work.audioSync()) subaudio.enqueue(job);
});
// What the background passes learn (a title's words and poster, a subtitle's language
// or timing, an OCR'd track) reaches the library in ONE rescan per burst: a pass
// finishes something every second or few, and each rescan sends every connected app
// back for the library. `gapMs` after the last one at the earliest; somebody waiting
// (Resync, Undo) gets theirs at once. files: false: no file was written, so no folder
// is read again.
//
// A new library's passes go on for days, and nobody waits for most of what they learn: it
// comes every five minutes, and every half minute only for a film somebody is watching
// or one that came in today.
const BG_RESCAN_GAP_MS = 5 * 60 * 1000;
const BG_RESCAN_SOON_MS = 30 * 1000;
const waitedFor = (video) => {
  const file = scanner.walkedStat(video);
  return !file || Date.now() - file.mtimeMs < 24 * 3600 * 1000 || require("./src/lib/inuse").streamingNow(scanner.idForPath(video));
};
const bgRescan = (() => {
  let timer = null;
  let due = Infinity;
  let lastAt = 0;
  let walk = false;
  let waiters = [];
  const run = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    due = Infinity;
    lastAt = Date.now();
    const these = waiters;
    const read = walk;
    waiters = [];
    walk = false;
    // (a build that fails keeps the library it had — scanner.js build — and
    // whoever waits is still told: the players reload what they have)
    (read ? scanner.scanAsync() : scanner.rebuild()).catch(() => scanner.scan()).catch((e) => {
      console.warn(`[scan] the rescan failed: ${(e && e.message) || e} — the library keeps what it had`);
    }).then(() => {
      // (most of what a pass looks at turns out as it was: nobody asks again for that)
      realtime.libraryMoved();
      for (const fn of these) { try { fn(); } catch {} }
    });
  };
  // after(fn): called once the rescan that includes this news is done
  return ({ now = false, after = null, files = true, waitMs = 3000, gapMs = BG_RESCAN_GAP_MS } = {}) => {
    if (after && !waiters.includes(after)) waiters.push(after);
    if (files) walk = true;
    if (now) return run();
    const at = Math.max(Date.now() + waitMs, lastAt + gapMs);
    if (at >= due) return;
    if (timer) clearTimeout(timer);
    due = at;
    timer = setTimeout(run, at - Date.now());
    timer.unref?.();
  };
})();
// A subtitle was lined up with the audio: the library learns the new timing verdicts
// and ★, and players on that title reload the track (they may switch to the ★ one).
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
  // (what it learned is in its own store: no file was written)
  require("./src/media/subaudio").events.on("synced", ({ video, source }) => {
    if (waitedFor(video)) bgRescan({ files: false, gapMs: BG_RESCAN_SOON_MS });
    touched.set(video, source);
    bgRescan({ now: source === "resync" || source === "undo", after: tell, files: false });
  });
  // A Hebrew track was translated for a title that had none (media/subai.js):
  // the library lists it, and the players watching that title add it.
  require("./src/media/subai").events.on("ready", ({ video }) => {
    touched.set(video, "ai");
    bgRescan({ now: true, after: tell });
  });
}
// A file's tracks were just named from their text: the library learns the names.
require("./src/media/sublang").events.on("detected", (video) => bgRescan({ files: false, gapMs: waitedFor(video) ? BG_RESCAN_SOON_MS : BG_RESCAN_GAP_MS }));

// Online metadata (genres, synopsis, art) fills in after each scan
scanner.events.on("scanned", () => online.enrich(scanner.allItems()));
// IMDb ids + Cinemeta metadata for what is on disk, so a detail page never
// waits on a provider for a title we already have.
require("./src/media/librarywarm");
if (config.FFMPEG) require("./src/media/artwarm");
// Intros and credits, detected from the files themselves (chapters, then
// audio that repeats across a season) — the skip button and Up Next timing.
require("./src/media/introdetect");
// The progress bar's preview pictures: made when a title lands, and for the
// rest of the library in the quiet hours (media/scrubsprites.js).
require("./src/media/scrubsprites").start();
// …and the curves of its Dolby Vision profile 5 films (media/dv5.js).
require("./src/media/dv5").start();
// The daily round asks the outside world again: skip timestamps for the library and
// recently streamed episodes, library metadata and art. Episode lists and catalogue
// rows expire by themselves (6 to 24 h).
// One after the other, in this order: a computer that is on for an evening does the
// household's own first, and gets as far with the last one, which takes hours, as it gets.
{
  const daily = require("./src/lib/daily");
  // One verified snapshot a day of what cannot be rebuilt — profiles, watch
  // state, sign-ins, settings, config (lib/backup.js; restore steps there).
  daily.register("backup", () => require("./src/lib/backup").runDaily());
  // …and once a week the newest snapshot is proved restorable: unpacked into
  // a temporary folder, read as the server would read it, counted, removed.
  daily.register("backup-drill", () => require("./src/lib/backup").drillIfDue());
  daily.register("library-metadata", () => online.refresh(scanner.allItems()));
  // older than 90 days, or from / to a profile that is gone
  daily.register("household-recs", () => require("./src/media/household").instance().daily());
  // The recommender's knowledge of titles (media/recs): what people watched, the
  // catalogue they browse, and a bounded step along what each person likes, so Home is
  // more than this week's trending. TMDB only, counted and capped (recs/index.js
  // BUDGET).
  daily.register("recommendations", () => require("./src/media/recs").sync());
  // The Calendar's dates (media/calendar.js): every title on anyone's calendar asked
  // again (a show quiet for half a year: weekly).
  daily.register("calendar", () => require("./src/media/calendar").refresh());
  // what the subtitle stores remember about files deleted two weeks ago
  daily.register("gone-files", () => require("./src/lib/gonefiles").daily());
  // (every episode, a second each)
  daily.register("skip-timestamps", () => require("./src/media/introdetect").refreshFromDatabases());
  daily.start();
}
// Search: the well-known titles (on disk, refreshed weekly off the request path),
// and the index built before anyone types.
require("./src/media/wellknown").start();
// their official Hebrew names (TMDB he-IL), a round every half hour until all are known
require("./src/media/hetitles").start();
{
  const t = setTimeout(() => require("./src/media/search").warm(), 3 * 1000);
  t.unref?.();
}
// The one score of each title, as far as the pages and lists on file tell it (media/scores.js).
{
  const t = setTimeout(() => require("./src/media/scores").seed().catch((e) => console.warn(`[scores] ${e.message}`)), 1000);
  t.unref?.();
}
// The recommender reads its index into memory right after boot and after each scan, a
// few ms at a time. No network. Until the first build is done Home uses the simpler
// taste model.
{
  const warmRecs = () => require("./src/media/recs").warm().catch(() => {});
  const t = setTimeout(warmRecs, 500);
  t.unref?.();
  scanner.events.on("scanned", warmRecs);
}
// What was fetched ahead leaves once it is watched (media/smartclean.js).
require("./src/media/smartclean").start();
// Overnight: next episodes downloaded ahead, and at quiet hours made playable
// without a live conversion.
require("./src/media/overnight").start();
// Every video file looked through once for parts that are missing, while nobody watches.
require("./src/media/filecheck").start();
require("./src/lib/watchdog").start();
require("./src/lib/healer").start();
// Health alerts to the admin, once each and again when they clear, and the
// dead-man's-switch ping ("healthPingUrl").
require("./src/lib/health").start();
// Storage drives: how full, how fast, and whether a network drive answers (asked in
// a child process with a deadline, so a hung NFS mount never holds the server).
require("./src/lib/drives").start();
// …and, when the admin has switched it on, a copy of the household's data on
// each of those drives once a day (lib/drivecopies.js; never while someone watches).
require("./src/lib/drivecopies").start();
// A store that could not be read at boot was restored from a good copy, or put in
// safe mode (lib/jsonstore.js): each such event is said ONCE, through the health
// alerts.
{
  const health = require("./src/lib/health");
  require("./src/lib/jsonstore").announceRecoveries((r, sentence) => {
    health.raise(`store:${r.store}`, r.safeMode ? "critical" : "warn", sentence, "Data safety");
  });
}
online.events.on("updated", () => bgRescan({ files: false, waitMs: 0, gapMs: 10 * 1000 }));

ocr.events.on("job", ({ path: file, ...job }) => {
  if (job.status === "done") bgRescan({ gapMs: BG_RESCAN_SOON_MS }); // pick up the new .srt
  realtime.broadcastAbout(scanner.findById(scanner.idForPath(file)), { type: "subtitle_ocr", ...job });
});

// Downloads that were in flight at the last stop go on. With "torrents": false the
// queue is left as it is on disk.
if (require("./src/lib/torrentgate").enabled()) require("./src/media/downloads").resume();

// Profiles ARE the accounts, so sign-in has nothing to migrate: only say the mode.
console.log(`[auth] mode=${require("./src/lib/authmode").get()}`);

// Children mode judges a title by the STRICTEST rating any board gave it. Ratings kept
// in an older shape are asked about again here when somebody in the house has it on;
// until then the gate uses what it has.
setTimeout(() => {
  try {
    if (require("./src/profiles").anyLimited()) require("./src/media/discover").refreshCertificates();
  } catch {}
}, 20000).unref();

// The library as the last run saw it, at once, with no folder read before the port
// listens. Once listening, a worker thread reads the folders and the index follows.
// With nothing saved, library requests wait for that first walk
// (scanner.libraryReady).
scanner.boot();
// Periodic rescan: the walk off the event loop (media/scanworker.js). What it found is said
// before the probes: a film deleted by hand has none, and a new library's go on for hours.
setInterval(() => {
  scanner.scanAsync().catch((e) => { console.warn(`[scan] rescan failed: ${(e && e.message) || e}`); }).then(() => { realtime.libraryMoved(); scanner.enrich(); });
}, config.SCAN_INTERVAL_MS);

// (bound at the top of this file, unless the keeper holds the port for us or the server before us
// still had it: then now)
require("./src/lib/supervisor").listen(server, AT, () => {
  // Last run's unfinished transcodes go only now that the port is OURS: a second
  // instance that lost the port must not delete the live one's. Synchronous, so it is
  // done before any request.
  try { require("./src/media/remux").bootSweep(); } catch {}
  // the jit cache: what idle jobs kept, bounded (media/jit.js sweepDisk)
  try { require("./src/media/jit").bootSweep(); } catch {}
  try { require("./src/media/torrent-transcode").bootSweep(); } catch {}
  // the torrent engine's code, read at a quiet moment instead of at the first
  // torrent played (media/torrent.js preload)
  try { require("./src/media/torrent").preload(); } catch {}
  // How many viewers this machine may encode for at once, from its CPU and its measured encode speed.
  try { require("./src/media/encbudget").start(); } catch {}
  // What the graphics card can encode, found out 40 s in, below normal priority; used
  // where it is measured better (hwEncode "auto").
  try { require("./src/media/hwenc").start(); } catch {}
  // What this machine gives the server (lib/resources.js): the open-file limit on
  // Linux sets how many connections are accepted, and whatever is not right is said
  // once here and stays on the admin's Health card.
  try {
    const resources = require("./src/lib/resources");
    const maxConn = resources.applyToServer(server);
    if (maxConn) console.log(`[resources] accepting up to ${maxConn} connections (open-file limit ${resources.fdLimit().soft})`);
    resources.announce();
  } catch {}
  // The port is ours (the keeper hears of it next, and probes /healthz from then on). This
  // process now owns data/, and no other (a test, a tool, a second copy) may write it
  // while it runs (lib/jsonstore.js).
  require("./src/lib/jsonstore").claimWhenPossible(config.DATA_DIR);
  // admin "Add your own file": link downloads go on, uploads wait for their page (media/uploads.js)
  setTimeout(() => { require("./src/media/uploads").resume().catch((e) => console.warn("[upload] resume:", e && e.message)); }, 3000).unref();

  // The website's modules re-printed and put together now, off the event loop,
  // instead of on the first page load (lib/jsassets.js warm, lib/jspacks.js).
  try {
    const site = path.join(__dirname, "public");
    require("./src/lib/jsassets").keepIn(path.join(config.CACHE_DIR, "site-code.json"));
    Promise.resolve(require("./src/lib/jspacks").current(site, require("./src/lib/assetver").BOOT_ENTRIES)).catch(() => {});
  } catch {}
  // The franchise list (165 small files), a file at a time: the first Home needs it.
  require("./src/media/franchises").warm().catch(() => {});
  // The code the apps' first requests load (lib/warmup.js), one module at a
  // time from 30 s on, instead of on the spot by the first visitor of each.
  try { require("./src/lib/warmup").warm(); } catch {}
  // The first walk of the folders, now that the port is ours (with the last run's library to show, a few
  // seconds later: whoever waited for the restart is asking now).
  const fromSaved = !!scanner.index.scannedAt;
  new Promise((go) => setTimeout(go, fromSaved ? 4000 : 0))
    .then(() => scanner.scanAsync())
    .catch((e) => { console.warn(`[scan] first walk failed (${(e && e.message) || e}); reading the folders here`); scanner.scan(); })
    .then(() => {
      scanner.enrich();
      const moved = require("./src/profiles").followsToList();
      if (moved) console.log(`[profiles] what ${moved} people followed is in their My List now`);
      if (!fromSaved) console.log(`[scan] library: ${scanner.index.movies.length} movies, ${scanner.index.shows.length} shows`);
    });
  // Whoever waited for the restart is asking now: what nobody waits for starts a moment later, one at a
  // time. (Starting a program holds the event loop 5 to 40 ms, asking Windows for its network
  // adapters 100 ms.)
  require("./src/lib/warmup").warm({ delayMs: 2000, gapMs: 200, load: (f) => f(), modules: [
    // the commit this process runs: the admin's update card compares it against HEAD on disk to say
    // "restart to apply"
    () => require("./src/lib/updatecheck").captureBoot(),
    // what kind of disk each library root is (lib/disktype.js), so the first viewer already gets the right
    // read pattern; a folder on a network drive that hangs must not hold the server
    () => {
      for (const root of [...config.LIBRARIES.movies, ...config.LIBRARIES.shows]) {
        require("fs").promises.stat(root).then((st) => require("./src/lib/disktype").kindFor(root, st.dev)).catch(() => {});
      }
    },
    () => config.lookForPython().then(() => console.log(`    auto-OCR ${config.ocrAvailable ? "ok" : "unavailable (needs python + tesseract)"}`)),
    // (of two adapters the good one is named, which the system is asked for)
    () => lanaddr.look().catch(() => null).then((ip) => sayWhere(ip || lanaddr.elsewhere() || "localhost")),
  ] });
  setInterval(() => lanaddr.look().catch(() => {}), 3600 * 1000).unref();
});

const sayWhere = (network) => {
  const { movies, shows } = scanner.index;
  console.log("");
  console.log("  ⌘ Aurora is running");
  console.log("");
  console.log(`    Local    http://localhost:${config.PORT}`);
  console.log(`    Network  http://${network}:${config.PORT}`);
  console.log(`    Admin    http://localhost:${config.PORT}/admin`);
  console.log("");
  console.log(scanner.index.scannedAt ? `    Library  ${movies.length} movies, ${shows.length} shows` : "    Library  being read");
  console.log(`    ffmpeg   ${config.ffmpegAvailable ? "ok" : "MISSING - no embedded subtitles"}`);
  console.log("");
  if (!config.ADMIN_PASSWORD) {
    console.warn(
      "    ⚠ No admin password set — /admin is disabled. Set AURORA_ADMIN_PASSWORD in .env (see .env.example)."
    );
  }
  // Aurora's APIs assume a trusted LAN. A non-private "Network" address means
  // this box may be reachable from the internet — say so loudly.
  if (!isPrivate(network)) {
    console.warn(
      require("./src/lib/authmode").get() === "closed"
        ? `    ${network} is not a private LAN address — sign-in is required for everything (auth mode "closed").`
        : `    ⚠ ${network} is not a private LAN address and sign-in is not required for everything (auth mode "${require("./src/lib/authmode").get()}") — set it to "closed" or keep inbound connections firewalled.`
    );
  }
  if (!config.ADMIN_PASSWORD || !isPrivate(network)) console.log("");
};
