// Torrent module: resolves a title to an IMDb id (keyless, via Cinemeta),
// asks Torrentio for stream sources, and streams the chosen file over HTTP
// with range support via WebTorrent. Everything is cached so repeat opens
// are instant.
//
//   Cinemeta   https://v3-cinemeta.strem.io/catalog/{type}/top/search={q}.json
//   Torrentio  https://torrentio.strem.fun/lite/stream/{type}/{id}.json
//
// For personal use on a private network.
const fs = require("fs");
const path = require("path");
const { JsonStore } = require("../lib/jsonstore");
const perf = require("../lib/perf");
const config = require("../config");
const scanner = require("./scanner");
const gate = require("../lib/torrentgate");

// WebTorrent is ESM - dynamic import avoids top-level await issues.
let WebTorrent = null;
const loadWebTorrent = async () => {
  if (!WebTorrent) {
    const mod = await import("webtorrent");
    WebTorrent = mod.default || mod;
  }
  return WebTorrent;
};

// Loaded ahead, at a quiet moment after boot (preload, from server.js): the
// module is hundreds of files, and the first torrent played after every
// restart paid for reading them — 0.65 s on this PC's idle core, ~4 s on a
// 2-CPU instance with company (tools/ttff/vps.js torrent-warm: add=+4010ms),
// the event loop held for the server's every other viewer meanwhile. Only the
// code: no client is made, no socket opened, until a torrent is played.
const preload = (delayMs = 60 * 1000) => {
  if (!gate.enabled()) return;
  const t = setTimeout(() => { loadWebTorrent().catch(() => {}); }, delayMs);
  t.unref?.();
};

const CACHE_DIR = path.join(config.CACHE_DIR, "torrents");

// ---------- torrent-metadata cache ----------
// The raw .torrent of every torrent we've ever readied, keyed by infoHash.
// A cached re-add (replay, post-eviction seek, server restart) skips the
// swarm metadata hunt entirely — the slowest cold step on weak swarms, and
// the reason a magnet-only re-add needed a live peer just to remember what
// the torrent contained. Files run ~20–100KB; capped below.
try {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
} catch {}
const metadataCachePath = (infoHash) =>
  path.join(CACHE_DIR, `${infoHash}.torrent`);
const readCachedMetadata = (infoHash) => {
  try {
    return fs.readFileSync(metadataCachePath(infoHash));
  } catch {
    return null;
  }
};
const MAX_CACHED_TORRENTS = 300;
const sweepMetadataCache = (dir = CACHE_DIR, max = MAX_CACHED_TORRENTS) => {
  try {
    const entries = fs.readdirSync(dir).filter((f) => f.endsWith(".torrent"));
    if (entries.length <= max) return;
    entries
      .map((f) => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => a.m - b.m)
      .slice(0, entries.length - max)
      .forEach(({ f }) => {
        try {
          fs.unlinkSync(path.join(dir, f));
        } catch {}
      });
  } catch {}
};
// ---------- verified-bitfield persistence (S5) ----------
// webtorrent re-hashes a torrent's ENTIRE store every time it is re-added:
// after a server restart, a fully-downloaded multi-GB film pays a whole-disk
// hash check before one byte can be served — the "it says downloaded but the
// seek takes 30s" disease. webtorrent natively accepts a startup `bitfield`
// (opts.bitfield, applied at metadata time behind its own length guard), so
// the verified map is saved on every sweep and handed back on re-add.
// Guards: the store files must still exist with EXACTLY the saved sizes, or
// the whole map is discarded and a normal verify runs — failures only ever
// fall toward re-checking. Save ordering is naturally safe: a piece reaches
// the store BEFORE its bit is set, so a saved bit can never describe
// unwritten data. Eviction destroys the store, so it drops the sidecar too.
const bitfieldPath = (infoHash) => path.join(CACHE_DIR, `${infoHash}.bitfield.json`);
// OFF the event loop (2026-10-26): the sweep ran a statSync per file and a
// writeFileSync per torrent every minute, and on a busy disk — a torrent
// arriving fast while streams are written — those waited 6–13 s each, with
// every request in the house waiting behind them (docs/qa/capacity-2026-10).
// The map is taken first, the sizes after: a bit is set only once its piece
// is in the store, so the sizes can only be at least what the map describes.
const savingBitfield = new Set(); // infoHash: one save at a time per torrent
const saveBitfield = (t) => {
  try {
    if (!t || !t.ready || !t.bitfield || !t.files || t.files.length === 0) return;
    if (!(t.progress > 0)) return; // nothing verified yet — nothing to save
    if (savingBitfield.has(t.infoHash)) return;
    const infoHash = t.infoHash;
    const bitfield = Buffer.from(t.bitfield.buffer).toString("base64");
    const abs = t.files.map((f) => path.join(t.path, f.path));
    savingBitfield.add(infoHash);
    Promise.all(abs.map((a) => fs.promises.stat(a).then((st) => ({ abs: a, size: st.size }))))
      .then((files) => fs.promises.writeFile(bitfieldPath(infoHash), JSON.stringify({ v: 1, savedAt: Date.now(), files, bitfield })))
      .catch(() => {}) // a missed save just means a re-verify next boot
      .finally(() => savingBitfield.delete(infoHash));
  } catch {}
};
const loadStartupBitfield = (infoHash) => {
  try {
    const j = JSON.parse(fs.readFileSync(bitfieldPath(infoHash), "utf-8"));
    if (j.v !== 1 || !j.bitfield || !Array.isArray(j.files) || j.files.length === 0) return null;
    for (const f of j.files) {
      if (fs.statSync(f.abs).size !== f.size) return null;
    }
    return new Uint8Array(Buffer.from(j.bitfield, "base64"));
  } catch {
    return null;
  }
};
const dropBitfield = (infoHash) => {
  try { fs.unlinkSync(bitfieldPath(infoHash)); } catch {}
};
// Corruption tripwire (learned 2026-08-26): skipping re-verification also
// skips corruption DETECTION — a bitfield that immortalizes bytes damaged by
// the double-writer era (two instances sharing %TEMP%/webtorrent) makes
// ffmpeg die on "verified" data forever. Any consumer that catches a hard
// decode/read failure on a torrent calls this: the sidecar is dropped so the
// NEXT add runs a full verify, and the store re-earns its trust.
const distrustBitfield = (infoHash) => {
  dropBitfield(infoHash);
  console.warn(
    `[torrent] bitfield distrusted for ${String(infoHash).slice(0, 8)}… — next add will re-verify`,
  );
};

const saveMetadata = (t) => {
  try {
    if (!t || !t.torrentFile) return;
    const file = metadataCachePath(t.infoHash);
    if (fs.existsSync(file)) return;
    fs.writeFile(file, t.torrentFile, (err) => {
      if (!err) sweepMetadataCache();
    });
  } catch {}
};
const STORE = new JsonStore(
  path.join(config.CACHE_DIR, "torrent-streams.json"),
  {
    streams: {}, // "type|id" -> { at, streams }
    ids: {}, // "type|title|year" -> imdbId
  },
);
// Tolerate an older on-disk shape (pre-rewrite the file only had { torrents })
if (!STORE.data.streams) STORE.data.streams = {};
if (!STORE.data.ids) STORE.data.ids = {};

// Full Torrentio (not /lite) - many more sources per title
const TORRENTIO_BASE = "https://torrentio.strem.fun";
const CINEMETA_BASE = "https://v3-cinemeta.strem.io";
const STREAMS_TTL = 6 * 3600 * 1000;
// parser/ranking version — older cached lists must recompute.
// 5: packs no longer penalised. 6: pre-release copies (CAM, TS, TC, screener,
// HC) and burned-in subtitles read by media/releasekind.js, marked, ranked last.
// 7: `formats` — the picture and sound badges (media/formats.js).
const STREAMS_V = 7;
// A cached source list is only ever answered from while it is under six hours
// old and of today's shape (getSources below); after that it is dead weight —
// and nothing removed it. Every title ever opened stayed in the file, the
// file was read whole at boot and held in memory, and EVERY new lookup wrote
// all of it back (3 MB on the live server after ten weeks, one write per
// title page opened). The lists that can no longer be answered from are
// dropped when the file is loaded and before each save. `ids` (title ->
// IMDb id, permanent) is kept as it is.
const liveStreams = (entry, now) =>
  !!entry && entry.v === STREAMS_V && now - entry.at < STREAMS_TTL;
const pruneStreams = (now = Date.now()) => {
  let dropped = 0;
  for (const key of Object.keys(STORE.data.streams)) {
    if (!liveStreams(STORE.data.streams[key], now)) {
      delete STORE.data.streams[key];
      dropped++;
    }
  }
  return dropped;
};
pruneStreams();
// How long Torrentio gets to answer. This was 15s and that is below its floor:
// measured 2026-07-31 over eleven requests across six titles, it never replied
// faster than 19.4s, clustering on two plateaus at ~19.4s and ~38.9s (the same
// scrape window, sometimes run twice). Every lookup therefore aborted, the route
// returned 502, and both the site and the TV showed no sources at all — for the
// 22 hours since the last request that beat the old budget.
const SOURCES_TIMEOUT = 51000;
const VIDEO_EXT = [".mp4", ".mkv", ".webm", ".avi", ".m4v", ".mov"];

// Memoise the PROMISE (not the instance) so two requests racing before the
// first import resolves can't each construct a second WebTorrent client.
let clientInstance = null;
let clientPromise = null;
const getClient = () => {
  // "torrents": false — the client is never constructed (lib/torrentgate.js).
  if (!gate.enabled()) return Promise.reject(gate.offError());
  if (!clientPromise) {
    clientPromise = loadWebTorrent().then((W) => {
      // Cap peer connections per torrent. A completed torrent otherwise keeps
      // dialing new peers to seed — climbing to 100+ sockets at 0 MB/s, which
      // both wastes resources and looks alarming in the buffering UI. 40 is
      // plenty for fast streaming.
      // seedOutgoingConnections:false makes webtorrent itself ignore peers
      // offered by trackers/DHT/PEX once a torrent is done — it stops dialing
      // out the moment there is nothing left to fetch (see quiesce()).
      // utp:false — with utp-native installed, webtorrent dials EVERY IPv4
      // peer uTP-first and only falls back to TCP after the whole 21-35s
      // retry ladder; each dead uTP attempt squats in the maxConns budget.
      // aria2 dials TCP immediately, and this network is documented UDP-
      // hostile. Measured 2026-08-23: same swarm, aria2 44 conns vs our 20.
      // numwant:200 — webtorrent's default asks a tracker for only 50
      // addresses, once per ~30min; ask for more up front (trackers clamp
      // as they see fit).
      // uploadLimit: webtorrent does no choking — every connected peer that
      // asks is sent pieces as fast as the line takes them. On a home line
      // the UPLINK is what a remote viewer's stream goes out on, and a
      // saturated uplink also delays the ACKs of everything coming in, the
      // torrent's own download included. So uploads are capped (config
      // "torrentUploadKBps", KB/s; -1 or 0 = no cap). The DEFAULT is -1, no
      // cap, exactly as before — the owner's decision (2026-10-18: "No cap on
      // downloads at all"): nothing here limits a torrent's speed or its
      // connections unless the admin sets this. (512 KB/s, 4 Mbit/s, would
      // keep a 20 Mbit/s uplink free for a remote viewer's stream.)
      clientInstance = new W({
        maxConns: 40,
        seedOutgoingConnections: false,
        utp: false,
        tracker: { getAnnounceOpts: () => ({ numwant: 200 }) },
        ...(config.TORRENT_UPLOAD_KBPS > 0 ? { uploadLimit: config.TORRENT_UPLOAD_KBPS * 1024 } : {}),
      });
      // Pieces of several MB pass through Buffers at tens of MB a second
      // while the JavaScript heap stays small, so V8 may not collect for a
      // long time and the process grows past a GB of garbage (measured:
      // lib/memnudge.js). While the client exists, a look every 2 s.
      const nudge = setInterval(() => { try { require("../lib/memnudge").check(); } catch {} }, 2000);
      nudge.unref?.();
      // A client-level error with no listener throws out of the event loop;
      // the process guard catches it but the client can be left wedged. Log it.
      clientInstance.on("error", (err) =>
        console.error(
          "[torrent] client error:",
          err && err.message ? err.message : err,
        ),
      );
      return clientInstance;
    });
  }
  return clientPromise;
};

// Evict torrents nobody is watching so RAM / sockets / disk don't grow without
// bound over a long-running server. lastAccess is bumped on every stream/status
// touch; a torrent idle past the threshold is removed (and its files freed).
const torrentAccess = new Map(); // infoHash -> last-access ms
const TORRENT_IDLE_MS = 30 * 60 * 1000; // 30 min untouched -> evict
const MAX_TORRENTS = 12; // hard cap; evict least-recently-used beyond it
const touchTorrent = (infoHash) => torrentAccess.set(infoHash, Date.now());

// ---------- pre-warm on intent ----------
// The sources list opening means someone is choosing RIGHT NOW — join the
// ★ BEST pick's swarm early (metadata + peer connections), so pressing Play
// starts on a warm torrent instead of a cold add. Strictly bounded: one warm
// slot (a newer intent replaces the old), one piece selected (an EMPTY
// selection across ticks is the known piece-picker crash), never allowed to
// fill the client, and swept after 5 minutes if nobody pressed Play.
const WARM_TTL_MS = 5 * 60 * 1000;
const warmed = new Map(); // infoHash -> warmedAt
const peerBoosts = new Map(); // infoHash -> last re-discovery nudge
const warmTorrent = (infoHash) => {
  if (!gate.enabled()) return;
  if (!config.PREWARM || !infoHash) return;
  const cl = clientInstance;
  if (cl && cl.torrents.some((t) => t.infoHash === infoHash)) return; // already live
  if (cl && cl.torrents.length >= MAX_TORRENTS - 1) return; // real streams first
  for (const [oldHash] of warmed) {
    if (oldHash === infoHash) continue;
    // The viewer moved on to another title — retarget the single warm slot.
    warmed.delete(oldHash);
    removeTorrent(oldHash).catch(() => {});
  }
  const warmAt = Date.now();
  warmed.set(infoHash, warmAt);
  perf.note(infoHash, "prewarmed", true);
  readyTorrent(infoHash)
    .then((t) => {
      // Withhold the payload — a warm torrent holds connections, not bytes.
      // If Play already arrived (any touch after ours), leave the selection
      // alone: scopeToFile owns it now. (Even a lost race here self-heals —
      // every range request re-scopes.)
      if (!warmed.has(infoHash)) return;
      if ((torrentAccess.get(infoHash) || 0) > warmAt + 1000) return;
      try {
        // Selections are PER FILE in webtorrent (deselect(0, N) matches no
        // interval and silently does nothing — measured: a "warm" torrent
        // downloaded all 123MB). Drop each file's auto-selection, keep piece
        // 0 so the selection is never empty across ticks (the known
        // piece-picker crash).
        for (const f of t.files) f.deselect();
        t.select(0, 0, false);
      } catch {}
    })
    .catch(() => warmed.delete(infoHash));
};

// In-flight remove+destroyStore teardowns. A readyTorrent re-add racing a
// pending remove reads through half-destroyed store handles — the new
// instance's reads then hang forever (~4MB then silence; seen live
// 2026-07-24, and the failed unlinks are why stale staging piles up on C:).
const removing = new Map(); // infoHash -> Promise<void>

setInterval(() => {
  const cl = clientInstance;
  if (!cl) return;
  const now = Date.now();
  const evict = (t, why) => {
    const hash = t.infoHash;
    const p = new Promise((resolve) => {
      try {
        dropBitfield(hash); // the store dies with the torrent — so does its map
        cl.remove(hash, { destroyStore: true }, (err) => {
          if (err)
            console.warn(
              `[torrent] destroyStore failed for ${hash.slice(0, 8)}…:`,
              err.message,
            );
          resolve();
        });
      } catch {
        resolve();
      }
    });
    removing.set(hash, p);
    p.finally(() => {
      if (removing.get(hash) === p) removing.delete(hash);
    });
    torrentAccess.delete(hash);
    peerBoosts.delete(hash);
    perf.flush(hash, `evict-${why}`);
    console.log(`[torrent] evicted ${why} ${hash.slice(0, 8)}…`);
  };
  // 0) warm torrents: any real touch after the warm promotes them to normal
  //    lifecycle; abandoned ones (sources page opened, nothing played) go
  //    after WARM_TTL_MS instead of holding a swarm for 30 minutes.
  for (const [hash, at] of warmed) {
    const t = cl.torrents.find((x) => x.infoHash === hash);
    if (!t) {
      warmed.delete(hash);
      continue;
    }
    if ((torrentAccess.get(hash) || 0) > at + 2000) {
      warmed.delete(hash); // promoted — someone pressed Play
      continue;
    }
    if (now - at > WARM_TTL_MS) {
      warmed.delete(hash);
      evict(t, "warm-abandoned");
    }
  }
  // 0.5) under-peered ACTIVE streams: webtorrent never re-asks for peers on
  //      its own (one 50-address announce, then ~30 min of silence; DHT ~15
  //      min — verified in its lib) — so nudge tracker + DHT for any
  //      actively-watched torrent running low. Politeness: one nudge per
  //      torrent per 3 minutes, watched-in-the-last-2-min torrents only.
  for (const t of cl.torrents) {
    if (t.done || t._auroraQuiesced || !t.ready) continue;
    if (now - (torrentAccess.get(t.infoHash) || 0) > 120000) continue;
    if ((t.numPeers || 0) >= 12) continue;
    if (now - (peerBoosts.get(t.infoHash) || 0) < 180000) continue;
    peerBoosts.set(t.infoHash, now);
    try {
      t.discovery && t.discovery.tracker && t.discovery.tracker.update();
    } catch {}
    try {
      const dht = t.discovery && t.discovery.dht;
      if (dht && typeof dht.lookup === "function") dht.lookup(t.infoHash);
    } catch {}
    console.log(
      `[torrent] peer boost ${t.infoHash.slice(0, 8)}… (${t.numPeers} peers)`,
    );
  }
  // 1) idle eviction — and stop peer discovery on anything already complete
  //    (covers torrents that came up 100% from the store, whose 'done' event
  //    fired before we could listen for it). Surviving torrents get their
  //    verified bitfield persisted so a server restart never re-hashes them.
  for (const t of [...cl.torrents]) {
    if (now - (torrentAccess.get(t.infoHash) || 0) > TORRENT_IDLE_MS)
      evict(t, "idle");
    else {
      saveBitfield(t);
      if (servedContentComplete(t)) quiesce(t, "sweep");
    }
  }
  // 2) hard cap — drop least-recently-used, but never one touched in the last
  //    2 min (i.e. actively streaming)
  if (cl.torrents.length > MAX_TORRENTS) {
    const cold = [...cl.torrents]
      .filter((t) => now - (torrentAccess.get(t.infoHash) || 0) > 120000)
      .sort(
        (a, b) =>
          (torrentAccess.get(a.infoHash) || 0) -
          (torrentAccess.get(b.infoHash) || 0),
      );
    for (const t of cold.slice(0, cl.torrents.length - MAX_TORRENTS))
      evict(t, "over-cap");
  }
}, 60000).unref?.();

// ---------- quiescing a finished torrent ----------
// Once every byte we need is verified on disk there is nothing left to find:
// announcing to trackers, answering DHT and holding wires open only burn
// sockets and CPU. From here on the file is served straight off disk (see the
// fast path in recoveringStream), so we stop looking for peers entirely.
//
// Deliberately REVERSIBLE — discovery is never destroyed, only silenced — so a
// later request for a different, incomplete file of the same torrent (packs)
// can bring it back to life via unquiesce().
const quiesce = (t, why) => {
  if (!t || t._auroraQuiesced) return;
  t._auroraQuiesced = true;
  try {
    const tracker = t.discovery && t.discovery.tracker;
    if (tracker) {
      tracker.setInterval(0); // halt the periodic announce
      tracker.stop(); // tell trackers we're gone
    }
    // The DHT re-announce is a self-rescheduling timeout on torrent-discovery.
    if (t.discovery && t.discovery._dhtTimeout)
      clearTimeout(t.discovery._dhtTimeout);
    t.pause(); // no new/incoming peers while quiesced
    for (const w of [...(t.wires || [])]) {
      try {
        w.destroy();
      } catch {}
    }
  } catch (e) {
    console.warn(
      `[torrent] quiesce failed for ${t.infoHash.slice(0, 8)}…:`,
      e && e.message,
    );
  }
  console.log(
    `[torrent] ${t.infoHash.slice(0, 8)}… complete — stopped looking for peers (${why}), serving from disk`,
  );
};

const unquiesce = (t, why) => {
  if (!t || !t._auroraQuiesced) return;
  t._auroraQuiesced = false;
  try {
    t.resume();
    const tracker = t.discovery && t.discovery.tracker;
    if (tracker) {
      tracker.setInterval(); // back to the default announce interval
      tracker.start();
    }
  } catch (e) {
    console.warn(
      `[torrent] unquiesce failed for ${t.infoHash.slice(0, 8)}…:`,
      e && e.message,
    );
  }
  console.log(
    `[torrent] ${t.infoHash.slice(0, 8)}… looking for peers again (${why})`,
  );
};

// True when everything we actually serve from this torrent is on disk: either
// the whole torrent finished, or the single file we scoped it to did.
const servedContentComplete = (t) =>
  !!t && (t.done === true || !!(t._auroraFile && t._auroraFile.done));

// infoHash -> announce (tracker) list from Torrentio, for faster peer discovery
// (bounded: one entry per torrent ever offered otherwise — lib/caches.js)
const sourcesByHash = new (require("../lib/caches").BoundedMap)({ max: 2000, name: "torrent trackers by hash" });

// Public trackers to always include. HTTP/HTTPS/WSS (TCP-based) come FIRST and
// are the backbone: many networks — VPNs especially (NordVPN etc.) — block
// UDP, which kills both DHT and udp:// trackers, leaving peer discovery with
// no channel. TCP trackers get through. The udp:// entries are kept as a
// bonus for networks where UDP works (they announce in parallel and simply
// time out harmlessly where it doesn't).
const DEFAULT_TRACKERS = [
  // HTTP/HTTPS/WSS (TCP) — the backbone. On a UDP-filtered connection (many
  // residential ISPs + VPNs) DHT and udp:// trackers are dead, so the ONLY way
  // to find peers is TCP trackers. The more live ones we announce to, the more
  // torrents find reachable peers — so this list is deliberately broad.
  // All entries were verified reachable 2026-07-23. Refresh from a maintained
  // source when discovery degrades: github.com/ngosang/trackerslist (the
  // trackers_all_http / _https / _ws lists), keeping TCP entries first.
  "http://tracker.opentrackr.org:1337/announce",
  "https://tracker.pmman.tech:443/announce",
  "https://ht.therarbg.to:443/announce",
  "https://tracker.nekomi.cn:443/announce",
  "https://tracker.7471.top:443/announce",
  "https://021912.xyz:443/announce",
  "https://004430.xyz:443/announce",
  "https://tracker.bt4g.com:443/announce",
  "https://tr.nyacat.pw:443/announce",
  "https://t.213891.xyz:443/announce",
  "http://1337.abcvg.info:80/announce",
  "http://tracker.dler.org:6969/announce",
  "http://tracker.qu.ax:6969/announce",
  "http://t.overflow.biz:6969/announce",
  "http://ipv4announce.sktorrent.eu:6969/announce",
  "http://tracker.waaa.moe:6969/announce",
  "http://bittorrent-tracker.e-n-c-r-y-p-t.net:1337/announce",
  "wss://tracker.webtorrent.dev:443",
  "wss://tracker.openwebtorrent.com:443",
  "wss://tracker.btorrent.xyz:443",
  // UDP — faster where allowed (home networks without UDP filtering). These
  // simply time out harmlessly where UDP is blocked.
  //
  // Ordered by a real announce to each, 2026-07-27: these four answered in
  // ~2.5s with 30-50 peers apiece, while opentrackr timed out on both its UDP
  // and HTTP entries. The download engine tries this group first (see
  // magnetFor), so a dead tracker at the front is paid for in dead air before
  // the first peer — re-measure with tools like the announce check in this
  // file's history if discovery ever degrades again.
  "udp://open.demonii.com:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://exodus.desync.com:6969/announce",
  "udp://tracker.opentrackr.org:1337/announce",
];

// Torrentio `sources` look like "tracker:udp://..." and "dht:<nodeid>".
const trackersFromSources = (sources = []) =>
  sources
    .filter((s) => typeof s === "string" && s.startsWith("tracker:"))
    .map((s) => s.slice("tracker:".length));

// (lib/upstream.js: timeout, the host's fair share and breaker — a source
// list does not wait on a provider that is down — and it tells lib/signals)
const fetchJson = async (url, ms = 12000) => {
  const res = await require("../lib/upstream").fetch(url, {
    headers: { "User-Agent": "Aurora/1.0" },
    timeoutMs: ms,
  });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
};

const normalize = (s) =>
  (s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// ---------- title -> IMDb id (keyless, via Cinemeta) ----------

const resolveId = async (type, title, year) => {
  if (/^tt\d+$/i.test(title)) return title;

  // Prefer an IMDb id we already know from the library / metadata
  const libItem = scanner
    .allItems()
    .find((i) => normalize(i.title) === normalize(title));
  if (libItem && libItem.imdbId) return libItem.imdbId;

  const cacheKey = `${type}|${normalize(title)}|${year || ""}`;
  if (STORE.data.ids[cacheKey]) return STORE.data.ids[cacheKey];

  const cinemetaType = type === "series" ? "series" : "movie";
  const data = await fetchJson(
    `${CINEMETA_BASE}/catalog/${cinemetaType}/top/search=${encodeURIComponent(title)}.json`,
  );
  const metas = data.metas || [];
  if (metas.length === 0) return null;

  // Best match: exact title, preferring the right year when we have one
  const scored = metas
    .map((m) => {
      let score =
        normalize(m.name) === normalize(title)
          ? 2
          : normalize(m.name).includes(normalize(title))
            ? 1
            : 0;
      if (year && m.releaseInfo) {
        const my = parseInt(String(m.releaseInfo).slice(0, 4), 10);
        if (my === year) score += 2;
        else if (Math.abs(my - year) <= 1) score += 1;
      }
      return { m, score };
    })
    .sort((a, b) => b.score - a.score);

  const best = scored[0];
  const id = best && best.m.id && /^tt\d+/.test(best.m.id) ? best.m.id : null;
  if (id) {
    STORE.data.ids[cacheKey] = id;
    STORE.save();
  }
  return id;
};

// ---------- Torrentio parsing ----------

const parseSeeders = (title) => {
  const m = title.match(/\u{1F464}\s*([\d,.]+)/u);
  return m ? parseInt(m[1].replace(/[,.]/g, ""), 10) : 0;
};

const parseSizeString = (title) => {
  const m = title.match(/\u{1F4BE}\s*([\d.,]+\s*[KMGT]?B)/iu);
  return m ? m[1].trim() : null;
};

const parseSizeBytes = (title) => {
  const s = parseSizeString(title);
  if (!s) return 0;
  const num = parseFloat(s.replace(",", "."));
  if (/GB/i.test(s)) return Math.round(num * 1024 ** 3);
  if (/MB/i.test(s)) return Math.round(num * 1024 ** 2);
  if (/KB/i.test(s)) return Math.round(num * 1024);
  return Math.round(num * 1024 ** 3);
};

const parseQuality = (name) => {
  const n = (name || "").toLowerCase();
  if (n.includes("2160") || n.includes("4k")) return "2160p";
  if (n.includes("1080")) return "1080p";
  if (n.includes("720")) return "720p";
  if (n.includes("480")) return "480p";
  return "SD";
};

// First line of Torrentio's `name` is the source, second is the quality label
const qualityLabel = (name) => {
  const parts = (name || "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  return parts[1] || parts[0] || "";
};

// The release name Torrentio puts on the first line of `title`
const releaseName = (title) => (title || "").split("\n")[0].trim();

// The provider Torrentio labels on the first line of `name` (e.g. "Torrentio",
// "ThePirateBay", "YTS")
const providerName = (name) => {
  const first = (name || "").split("\n")[0].trim();
  return first && first.toLowerCase() !== "torrentio" ? first : null;
};

// Rich release tags (HDR/DV, codec, audio, rip type) for display badges.
const parseTags = (name, title) => {
  const s = `${name} ${title}`;
  const tags = [];
  if (/dolby\s*vision|\bDV\b/i.test(s)) tags.push("DV");
  if (/HDR10\+|HDR10|\bHDR\b/i.test(s)) tags.push("HDR");
  if (/\bREMUX\b/i.test(s)) tags.push("REMUX");
  else if (/blu-?ray|\bBDRemux\b|\bBDRip\b|\bBRRip\b/i.test(s))
    tags.push("BluRay");
  else if (/web-?dl/i.test(s)) tags.push("WEB-DL");
  else if (/webrip/i.test(s)) tags.push("WEBRip");
  else if (/hdrip|hdtv/i.test(s)) tags.push("HDRip");
  // (a cinema copy is not a tag: media/releasekind.js reads it, and the row
  // wears its own badge and sentence — `badge`, `warning`)
  if (/atmos/i.test(s)) tags.push("Atmos");
  else if (/truehd/i.test(s)) tags.push("TrueHD");
  else if (/dts-?hd/i.test(s)) tags.push("DTS-HD");
  else if (/\bDTS\b/i.test(s)) tags.push("DTS");
  else if (/ddp|dd\+|e-?ac-?3|eac3/i.test(s)) tags.push("DD+");
  if (/av1/i.test(s)) tags.push("AV1");
  else if (/x265|h\.?265|hevc/i.test(s)) tags.push("H.265");
  else if (/x264|h\.?264|avc/i.test(s)) tags.push("H.264");
  return tags;
};

// A copy made before the film is out at home (CAM, TS, TC, screener, HC) or
// with subtitles burned in — media/releasekind.js has the rules.
const releasekind = require("./releasekind");
const { formats } = require("./formats");

// A dubbed release (re-voiced audio, or foreign-audio-only with no English
// track) should never be the recommended pick — if it's not the source
// language it can't be "best". Multi-audio packs that still include English
// stay eligible.
const isDubbed = (title, languages) =>
  /\b(dub|dubbed|dublado|dubbing)\b/i.test(title) ||
  (languages.length > 0 && !languages.includes("EN"));

// Collection packs (a movie inside a "Top 250" / trilogy / 110 GB anthology
// torrent). They're bad sources: swarms are weaker per-file, metadata for a
// giant torrent is slow to fetch, and the odds of a usable peer for YOUR file
// are low ("637 seeders" on an IMDb-250 pack found zero usable peers live).
// For movies, any fileIdx > 0 means multi-file; for series that's the normal
// season-pack shape, so only name-matched collections are flagged there.
const PACK_RE =
  /\b(complete|collection|anthology|trilogy|duology|quadrilogy|boxset|box ?set|movie ?pack|top ?\d{2,4}|filmography|collezione|saga)\b/i;
const isPack = (s, ttType) =>
  PACK_RE.test(s.release || "") || (ttType === "movie" && (s.fileIdx || 0) > 0);

// "Best value" score for ranking + the recommended pick: 1080p is the sweet
// spot, more seeders is better, and oversized files are penalised (slower to
// start and heavier to transcode). 4K sits below 1080p here on purpose.
// `sizeCapGb` is where the penalty starts: ~4.5 GB is fine for a movie, but a
// single EPISODE at 3.6 GB is remux-grade overkill — without a lower cap it
// outscored a 500 MB encode of the same episode.
const GB = 1024 ** 3;
const valueScore = (s, sizeCapGb = 4.5) => {
  if (s.cam || s.prerelease) return -1e6;
  const qBase =
    { "1080p": 100, "720p": 70, "2160p": 62, "480p": 40, SD: 20 }[s.quality] ??
    20;
  const seedBonus = Math.min(s.seeders || 0, 3000) / 100; // 0..30
  const gb = (s.sizeBytes || 0) / GB;
  const sizePenalty = gb > sizeCapGb ? (gb - sizeCapGb) * 8 : 0;
  // Packs are ranked like any other source (elia 2026-10-18: "we are
  // penalizing good pack sources when we shouldn't"): a well-seeded pack wins
  // on quality, seeders and size like everyone else. `pack` stays a label.
  // Burned-in subtitles cannot be turned off: below every clean copy.
  return qBase + seedBonus - sizePenalty - (s.hardsub ? HARDSUB_PENALTY : 0);
};
const HARDSUB_PENALTY = 200;

// The order every list is served in: clean copies, then burned-in subtitles,
// then pre-release copies (releasekind.tierOf); by value inside each.
const rankCompare = (sizeCap, extra = () => 0) => (a, b) =>
  releasekind.tierOf(a) - releasekind.tierOf(b) || valueScore(b, sizeCap) + extra(b) - (valueScore(a, sizeCap) + extra(a));
// The ★ Best: the first copy that may be picked for someone — never a
// pre-release copy, never a dub; a clean one before one with burned-in
// subtitles. None at all (every copy is a cinema recording): no ★, and
// nothing anywhere starts by itself.
const markBest = (streams) => {
  const best = streams.find((s) => releasekind.pickable(s) && !s.hardsub) || streams.find((s) => releasekind.pickable(s));
  if (best) best.recommended = true;
  return best || null;
};

const LANG_FLAGS = {
  "🇬🇧": "EN",
  "🇺🇸": "EN",
  "🇮🇱": "HE",
  "🇮🇳": "HI",
  "🇫🇷": "FR",
  "🇩🇪": "DE",
  "🇪🇸": "ES",
  "🇮🇹": "IT",
  "🇷🇺": "RU",
  "🇯🇵": "JA",
  "🇰🇷": "KO",
  "🇵🇹": "PT",
  "🇵🇱": "PL",
  "🇹🇷": "TR",
  "🇨🇳": "ZH",
};
const parseLanguages = (title) => {
  const langs = [];
  for (const [flag, code] of Object.entries(LANG_FLAGS)) {
    if (title.includes(flag) && !langs.includes(code)) langs.push(code);
  }
  return langs;
};

// ---------- sources ----------

// What this server has LEARNED about a title's sources (media/sourcememory.js:
// a source stalled here, failed a second-source probe, lost or won a race)
// nudges the ranking: a small penalty or bonus on the value score. A list in
// which no source has a history is returned exactly as it is — same array,
// same order, same ★ pick. The cached list is never modified.
const withHistory = (streamId, streams, ttType) => {
  let hist = null;
  try { hist = require("./sourcememory").forTitle(String(streamId).toLowerCase()); } catch {}
  if (!hist || !streams || !streams.length) return streams;
  const dlrace = require("./dlrace");
  const cfg = dlrace.resolveConfig(config.DOWNLOAD_RACE);
  const now = Date.now();
  const adj = new Map(streams.map((s) => [s, dlrace.scoreAdjust(hist, s.infoHash, now, cfg)]));
  if (![...adj.values()].some((v) => v !== 0)) return streams;
  const sizeCap = ttType === "series" ? 1.4 : 4.5;
  const order = new Map(streams.map((s, i) => [s, i]));
  const cmp = rankCompare(sizeCap, (s) => adj.get(s));
  const sorted = streams.slice().sort((a, b) => cmp(a, b) || order.get(a) - order.get(b));
  const out = sorted.map((s) => ({ ...s, recommended: undefined }));
  for (const s of out) delete s.recommended;
  markBest(out);
  return out;
};

// One Torrentio row → one source, as every client is sent it.
const toStream = (s, ttType) => {
  const title = (s.title || "").toString();
  const name = (s.name || "").toString();
  const languages = parseLanguages(title);
  const filename = s.behaviorHints?.filename || releaseName(title) || "video";
  const kind = releasekind.classify(name, `${title}\n${s.behaviorHints?.filename || ""}`);
  const stream = {
    infoHash: s.infoHash,
    fileIdx: s.fileIdx || 0,
    filename,
    release: releaseName(title),
    provider: providerName(name),
    quality: parseQuality(name),
    qualityLabel: qualityLabel(name),
    tags: parseTags(name, title),
    // the picture and sound badges every row shows: Dolby Vision, HDR10+,
    // Dolby Atmos, DTS:X… (media/formats.js)
    formats: formats(name, title),
    // any pre-release copy (the field every client already knows), its
    // kind, burned-in subtitles, and the words a row shows for them
    cam: kind.cam,
    prerelease: kind.prerelease,
    hardsub: kind.hardsub,
    badge: kind.badge,
    warning: kind.warning,
    dubbed: isDubbed(title, languages),
    seeders: parseSeeders(title),
    sizeString: parseSizeString(title),
    sizeBytes: parseSizeBytes(title),
    languages,
  };
  stream.pack = isPack(stream, ttType);
  return stream;
};

// Torrentio's rows → the list as it is cached and served: one row per
// torrent, ranked, capped, the ★ Best marked.
const rankList = (rows, ttType) => {
  const seen = new Set();
  let streams = (rows || [])
    .map((s) => toStream(s, ttType))
    .filter((s) => {
      if (!s.infoHash || seen.has(s.infoHash)) return false;
      seen.add(s.infoHash);
      return true;
    })
    // Best-value first: favour 1080p (the sweet spot), reward seeders, and
    // penalise oversized files (episodes use a much lower size cap than
    // movies). Burned-in subtitles below every clean copy, cinema copies at
    // the very end. Quality-specific browsing still works via the quality
    // filter pills.
    .sort(rankCompare(ttType === "series" ? 1.4 : 4.5));

  // Cap the list, but reserve slots per quality tier: a flat top-40 by value
  // let 1080p crowd out nearly every 4K option (large remuxes carry a big
  // size penalty), leaving the 4K filter pill almost empty. Guarantee the
  // best few of each tier survive the cap, in value order.
  const kept = new Set(streams.slice(0, 40));
  for (const q of ["2160p", "1080p", "720p", "480p", "SD"]) {
    for (const s of streams
      .filter((x) => x.quality === q && !x.cam)
      .slice(0, 8))
      kept.add(s);
  }
  streams = streams.filter((s) => kept.has(s));

  // Flag the top pick so the UI can recommend it (a pack competes like any
  // other source; never a cinema copy, never a dub).
  markBest(streams);
  return streams;
};

// …and what people here REPORTED about them ("Get another version":
// media/badreleases.js) — those go below the rest, marked, never ★.
const markBad = (streamId, streams) => {
  try { return require("./badreleases").apply(String(streamId).toLowerCase(), streams); } catch { return streams; }
};

// Fetch stream sources for a title. For series pass season+episode.
const getSources = async (type, title, year, season, episode) => {
  // Sources exist to feed the two engines; with torrents off nothing is asked
  // of Cinemeta or Torrentio on their behalf.
  if (!gate.enabled()) throw gate.offError();
  const ttType = type === "series" || type === "show" ? "series" : "movie";
  const imdbId = /^tt\d+$/i.test(title)
    ? title
    : await resolveId(ttType, title, year);
  if (!imdbId) return { imdbId: null, streams: [] };

  const streamId =
    ttType === "series" && season && episode
      ? `${imdbId}:${season}:${episode}`
      : imdbId;

  const cacheKey = `${ttType}|${streamId}`;
  const cached = STORE.data.streams[cacheKey];
  // Fresh AND in the current shape (older cached entries lack `tags`)
  if (liveStreams(cached, Date.now()) && cached.streams.length) {
    return { imdbId, streams: markBad(streamId, withHistory(streamId, cached.streams, ttType)) };
  }

  const data = await fetchJson(
    `${TORRENTIO_BASE}/stream/${ttType}/${streamId}.json`,
    SOURCES_TIMEOUT,
  );
  for (const s of data.streams || []) {
    if (s && s.infoHash) sourcesByHash.set(s.infoHash, trackersFromSources(s.sources));
  }
  const streams = rankList(data.streams || [], ttType);

  STORE.data.streams[cacheKey] = { at: Date.now(), streams, v: STREAMS_V };
  pruneStreams();
  STORE.save();
  return { imdbId, streams: markBad(streamId, withHistory(streamId, streams, ttType)) };
};

// ---------- external subtitles ----------
//
// The providers, the Hebrew/English-only policy and the encoding handling all
// live in media/websubs.js. This is just the two shapes the rest of the server
// asks for: raw tracks (the download manager saves them as sidecars) and
// player-ready tracks (proxied, because a browser can't unzip Wizdom's archive
// or guess Windows-1255).
const websubs = require("./websubs");

// opts: { release, fps } — the release being watched, so the subtitles timed
// for it come first (websubs.rank)
const getSubtitleSources = (type, imdbId, season, episode, opts = {}) =>
  websubs.list(type, imdbId, season, episode, opts);

const getSubtitles = async (type, imdbId, season, episode, opts = {}) =>
  (await websubs.list(type, imdbId, season, episode, opts)).map((s) => ({
    lang: s.lang,
    label: s.label,
    note: s.note || "",
    url: `/stream/websub?p=${s.provider}&r=${encodeURIComponent(s.ref)}${s.fps ? `&fps=${s.fps}` : ""}`,
  }));

// One track as WebVTT, for the player.
// (the punctuation of Hebrew files authored for players without bidi is put
// right on the way — media/subsync.js; their timing can only be judged against
// a file we hold, which a stream is not)
const fetchSubtitleAsVtt = async (track) => {
  const srt = websubs._internals.toSrt(await websubs.fetchSrt(track)) || "";
  return websubs.toVtt(require("./subsync").repair(srt, { subFps: track.fps }).srt);
};

// ---------- streaming ----------

// Add (or find) a torrent and resolve once its metadata + files are ready.
const _readyTorrent = (infoHash) =>
  new Promise((resolve, reject) => {
    getClient().then(async (cl) => {
      try {
        // Never re-add a torrent whose previous instance is still tearing down
        // (see `removing` above) — wait for the teardown to finish first.
        const rm = removing.get(infoHash);
        if (rm) {
          try {
            await rm;
          } catch {}
        }

        let t = cl.torrents.find((x) => x.infoHash === infoHash);
        if (t && t.ready) return resolve(t);

        if (!t) {
          // Trackers MUST be embedded in the magnet URI as &tr= params — passing
          // them only via the `announce` option leaves WebTorrent DHT-only, which
          // routinely finds 0 peers ("No nodes to query"). Combine Torrentio's
          // trackers with a strong public default set.
          const announce = [
            ...new Set([
              ...(sourcesByHash.get(infoHash) || []),
              ...DEFAULT_TRACKERS,
            ]),
          ];
          const trParams = announce
            .map((t) => "tr=" + encodeURIComponent(t))
            .join("&");
          const magnet = `magnet:?xt=urn:btih:${infoHash}&${trParams}`;
          // Cached .torrent first: metadata is instant and needs no peer.
          // (webtorrent merges the `announce` option into every torrentId
          // type, buffers included — verified against lib/torrent.js — so the
          // tracker set rides along exactly as it does for magnets.)
          const cached = readCachedMetadata(infoHash);
          // A persisted verified map (see saveBitfield) skips the full-store
          // re-hash after a restart; webtorrent length-guards it at metadata
          // time, and loadStartupBitfield already stat-guarded the files.
          const startup = loadStartupBitfield(infoHash);
          if (startup) {
            let set = 0;
            for (const b of startup) for (let m = b; m; m >>= 1) set += m & 1;
            console.log(
              `[torrent] restored verified bitfield for ${infoHash.slice(0, 8)}… (~${set} pieces) — skipping the re-hash`,
            );
          }
          const addOpts = startup ? { announce, bitfield: startup } : { announce };
          try {
            // No `path` option: stream from WebTorrent's default store. A custom
            // path can stall adds on Windows and isn't needed for streaming.
            if (cached) {
              try {
                t = cl.add(cached, addOpts);
              } catch (err) {
                // Corrupt/stale cache file — drop it, fall back to the magnet.
                try {
                  fs.unlinkSync(metadataCachePath(infoHash));
                } catch {}
                t = cl.add(magnet, addOpts);
              }
            } else {
              t = cl.add(magnet, addOpts);
            }
          } catch (err) {
            // Duplicate-add race: a magnet's infoHash isn't set synchronously, so
            // a concurrent request may have already added this torrent. Reuse it.
            const existing = cl.torrents.find((x) => x.infoHash === infoHash);
            if (existing) t = existing;
            else return reject(err);
          }
          console.log(
            `[torrent] add ${infoHash.slice(0, 8)}… (${announce.length} trackers${cached ? ", metadata cached" : ""})`,
          );
          perf.mark(infoHash, "add", {
            trackers: announce.length,
            fromMetadataCache: !!cached,
          });
          t.once("metadata", () => perf.mark(infoHash, "metadata"));
          t.once("wire", () => perf.mark(infoHash, "first_peer"));
          t.on("ready", () => {
            perf.mark(infoHash, "ready", {
              files: t.files.length,
              peersAtReady: t.numPeers,
            });
            saveMetadata(t); // future re-adds skip the metadata hunt
            console.log(
              `[torrent] ${infoHash.slice(0, 8)}… ready, ${t.files.length} files, ${t.numPeers} peers`,
            );
          });
          // Fully downloaded: stop hunting for peers and serve from disk. Deferred
          // a tick so webtorrent finishes its own 'done' bookkeeping (it calls
          // discovery.complete() right after this event) before we silence
          // discovery and drop wires.
          t.on("done", () => setTimeout(() => quiesce(t, "done"), 1000));
          // Persistent listener: readyTorrent's once("error") is removed after
          // ready, so a LATER torrent error (tracker failure, bad piece) would
          // otherwise be an unhandled 'error' event.
          t.on("error", (err) =>
            console.error(
              `[torrent] ${infoHash.slice(0, 8)}… error:`,
              err && err.message ? err.message : err,
            ),
          );
        }

        // Use once() + cleanup so repeated requests for the same not-yet-ready
        // torrent (buffering polls, parallel video/subtitle/HLS calls) don't pile
        // listeners onto the shared torrent object.
        const onReady = () => {
          cleanup();
          resolve(t);
        };
        const onError = (err) => {
          cleanup();
          reject(err);
        };
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error("Timed out finding peers"));
        }, 90000);
        const cleanup = () => {
          clearTimeout(timer);
          t.removeListener("ready", onReady);
          t.removeListener("error", onError);
        };
        t.once("error", onError);
        if (t.ready) onReady();
        else t.once("ready", onReady);
      } catch (err) {
        reject(err);
      }
    }, reject);
  });

// A file read stream that heals itself. WebTorrent streams created while the
// torrent is still RE-VERIFYING an existing store can wedge forever: a piece
// that gets store-verified after the stream attached never wakes the waiting
// read (seen live twice, 2026-07-24 — playback froze after ~4 MiB on torrents
// whose data was 100% on disk). If no bytes flow for 10s, destroy the inner
// stream and recreate it at the exact byte offset — after verification has
// settled the fresh stream sees the full bitfield and flows immediately. For
// genuinely starved swarms the periodic recreate is harmless churn.
const { PassThrough } = require("stream");
// Give the swarm a REAL readahead target around the playhead. webtorrent's
// own stream iterator marks at most TWO pieces critical ahead of a read
// (min(1MB/pieceLength, 2) — which rounds to ZERO for the 4MB pieces of
// typical movie releases), so a seek into cold territory crawled forward one
// piece at a time. A critical flag lets a faster wire hotswap-steal a slow
// wire's in-flight blocks for that piece — the "fetch HERE now" nudge a
// playhead needs. Upstream never clears _critical flags, but a flag on a
// completed piece is inert; the window is clamped to the requested range so
// no marks land outside what a read will actually select (inert flags on a
// pack's NEIGHBORING files would be permanent).
const READAHEAD_BYTES = 8 * 1024 * 1024;
const markCriticalWindow = (t, file, fromByte, lastByte) => {
  try {
    if (!t || t.done || !t.pieceLength || !t.pieces || !t.pieces.length) return;
    const abs = file.offset + fromByte;
    const pFrom = Math.floor(abs / t.pieceLength);
    // Byte budget, piece-count cap, inclusive range: count pieces = window.
    const count = Math.min(Math.ceil(READAHEAD_BYTES / t.pieceLength), 16);
    const pTo = Math.min(
      pFrom + count - 1,
      Math.floor((file.offset + lastByte) / t.pieceLength),
      t.pieces.length - 1,
    );
    if (pFrom > pTo) return;
    t.critical(pFrom, pTo);
  } catch {}
};

const recoveringStream = (file, { start = 0, end, torrent: t } = {}) => {
  const last = end === undefined ? file.length - 1 : end;
  const wanted = last - start + 1; // exactly what the caller promised its client
  const out = new PassThrough();
  let inner = null;
  let sent = 0;
  let lastData = Date.now();
  let closed = false;
  let resumedAt = -1; // `sent` at the last resume, so we can tell progress from a spin
  let stuckSince = 0; // when `sent` stopped advancing across resumes
  let waitingDrain = false; // the client is not reading: we are waiting for it, not for the swarm
  const RESUME_GIVE_UP_MS = 30000;

  // Pick up a range that ended early or failed. Measured live on a cold swarm:
  // webtorrent returns a *partial* range and emits 'end' (seen at +481308 of
  // 2097152), so resuming is the difference between a whole range and a lie.
  // We keep resuming while bytes flow, and give up only after half a minute of
  // no progress at all — failing loudly matters, because the routes turn a
  // stream error into a BROKEN response, which ffmpeg retries (-reconnect) and
  // the browser reports honestly, whereas a short body is taken as real data.
  const resumeOrFail = (why, err) => {
    if (closed) return;
    if (sent !== resumedAt) {
      resumedAt = sent;
      stuckSince = 0;
      console.warn(
        `[torrent] ${why} at +${sent}/${wanted} — resuming (${file.name})`,
      );
    } else if (!stuckSince) {
      stuckSince = Date.now();
    }
    if (stuckSince && Date.now() - stuckSince > RESUME_GIVE_UP_MS) {
      closed = true;
      clearInterval(tick);
      out.destroy(
        err || new Error(`range stuck at ${sent}/${wanted} (${why})`),
      );
      return;
    }
    // Two things must not happen: a hot loop when the inner read closes
    // instantly, and the heal timer spawning a SECOND inner read alongside this
    // one (two live readers would interleave bytes into `out` and corrupt the
    // range). A short delay fixes the first; refreshing lastData means the
    // 10-second heal check can't fire inside that window, which fixes the second.
    lastData = Date.now();
    const again = setTimeout(() => {
      if (!closed) spawn();
    }, 500);
    again.unref?.();
  };

  const spawn = () => {
    // FAST PATH: when every piece covering the remaining range is already
    // verified, read straight from the on-disk store file. Measured live
    // (2026-07-24): webtorrent's own read path wedges even on 100%-verified
    // torrents at cold offsets — ~one piece per heal cycle, tail reads dead —
    // while the bytes sit final on an idle disk. WebTorrent is only needed
    // for pieces that don't exist yet.
    try {
      if (t && t.path) {
        // progress >= 1 outranks the bitfield: on a store-resumed torrent
        // webtorrent sets its downloaded counters but NOT the public
        // bitfield (measured live: progress 1, file complete on disk, yet
        // bitfield reported pieces missing — which also wedges its streams).
        let all = t.progress >= 1;
        if (!all && t.bitfield && t.pieceLength) {
          all = true;
          const from = file.offset + start + sent;
          const to = file.offset + last;
          for (
            let i = Math.floor(from / t.pieceLength);
            i <= Math.floor(to / t.pieceLength);
            i++
          ) {
            if (!t.bitfield.get(i)) {
              all = false;
              break;
            }
          }
        }
        if (all) {
          inner = fs.createReadStream(path.join(t.path, file.path), {
            start: start + sent,
            end: last,
          });
          wire();
          return;
        }
        // NOTE: do NOT extend this to serve a PARTIAL verified stretch from
        // disk. Tried 2026-07-25 and it made streaming far worse: handing the
        // read back to webtorrent at every gap meant one 10s heal PER PIECE
        // (measured on Silo S03E04 — 14 heals with offsets marching in exact
        // 262144-byte steps, ~26 KB/s effective), because a disk read doesn't
        // drive webtorrent's piece selection the way its own read stream does.
        // The whole-range check above is only safe because it needs nothing more
        // from the swarm.
      }
    } catch {}
    // Every (re)spawned swarm read re-anchors the critical window at its
    // current offset — initial seeks and mid-range heals alike.
    markCriticalWindow(t, file, start + sent, last);
    try {
      inner = file.createReadStream({ start: start + sent, end: last });
    } catch (err) {
      // The torrent was destroyed under us — idle/over-cap eviction, or an
      // admin remove — and webtorrent throws "File is destroyed" synchronously.
      // From the heal timer below that was an uncaughtException every 2.5s
      // forever, with the HTTP response left hanging open (seen live
      // 2026-07-25). Fail the stream instead: the routes already turn a stream
      // error into a closed response, so the client can retry.
      if (!closed) {
        closed = true;
        clearInterval(tick);
        out.destroy(err);
      }
      return;
    }
    wire();
  };

  const wire = () => {
    const mine = inner;
    inner.on("data", (chunk) => {
      sent += chunk.length;
      lastData = Date.now();
      if (!out.write(chunk)) {
        mine.pause();
        waitingDrain = true;
        out.once("drain", () => {
          waitingDrain = false;
          lastData = Date.now();
          try {
            if (inner === mine) mine.resume();
          } catch {}
        });
      }
    });
    // The INNER read finishing is not the same as the RANGE being delivered.
    // Both routes send Content-Length up front, so ending short here is a lie:
    // the browser reports ERR_CONTENT_LENGTH_MISMATCH (seen live on the seek
    // prefetch), and ffmpeg — which reads offset seeks through this very route —
    // takes the short read as end-of-file, dies with "Invalid data found /
    // Error muxing a packet", and the player gets a 504 on a seek the swarm
    // could actually have served. Resume from where it stopped instead.
    inner.on("end", () => {
      if (closed) return;
      if (sent < wanted) return resumeOrFail("range ended short");
      closed = true;
      clearInterval(tick);
      out.end();
    });
    // A mid-range failure is recoverable the same way a stall is (see the heal
    // timer): try again from `sent`. Only give up when a retry gains nothing.
    inner.on("error", (err) => {
      if (closed) return;
      resumeOrFail(`read failed (${err && err.message})`, err);
    });
  };

  const tick = setInterval(() => {
    if (closed) {
      clearInterval(tick);
      return;
    }
    // A response still open is somebody watching this torrent, whether bytes
    // are moving or not (a player with a full buffer, or paused). The sweeper
    // used to hear of a viewer only when a REQUEST arrived — and a TV or a
    // browser plays a whole film from ONE range request: thirty minutes in,
    // the torrent was evicted as idle with its store destroyed, the read died
    // with "File is destroyed", and the film froze while the player asked
    // again and the swarm was joined from cold (measured: tools/stall-rig).
    if (t && t.infoHash) touchTorrent(t.infoHash);
    // The CLIENT not reading (its buffer is full, it paused) is not a stalled
    // swarm: no bytes are asked for, so none arrive. Recreating the read every
    // 10 s then only re-aimed the critical pieces at a paused position and
    // left one more chunk queued per round.
    if (waitingDrain) {
      lastData = Date.now();
      return;
    }
    if (Date.now() - lastData > 10000) {
      lastData = Date.now();
      console.warn(
        `[torrent] read stalled — recreating stream at +${sent} bytes (${file.name})`,
      );
      try {
        inner.removeAllListeners();
        inner.destroy();
      } catch {}
      spawn();
    }
  }, 2500);
  tick.unref?.();

  out.on("close", () => {
    closed = true;
    clearInterval(tick);
    try {
      inner && inner.destroy();
    } catch {}
  });

  spawn();
  return out;
};

// Scope piece-selection to one file of a multi-file torrent. The default
// whole-torrent selection makes webtorrent's per-block piece loop walk EVERY
// piece for every connected wire ON THE MAIN THREAD — a 250-movie collection
// pack (hundreds of thousands of pieces) was measured at 100%+ CPU and 5-6s
// HTTP latency. Deselect-all THEN select the file happens in one tick, so the
// selection is never empty when a peer event fires (the old trySelectWire
// "null.missing" crash trigger was an empty selection left across ticks).
const scopeToFile = (t, file) => {
  try {
    if (
      !t._auroraScoped &&
      t.files.length > 1 &&
      typeof t.deselect === "function"
    ) {
      t.deselect(0, t.pieces.length - 1, false);
      t._auroraScoped = true;
      console.log(
        `[torrent] ${t.infoHash.slice(0, 8)}… scoped to "${file.name}" (${t.files.length} files, ${t.pieces.length} pieces)`,
      );
    }
    if (typeof file.select === "function") file.select();
    // Remember what this torrent is actually serving, so "complete" can mean
    // "this file is complete" on a pack we only ever read one file from.
    t._auroraFile = file;
    // A pack whose OTHER file is now wanted needs its peers back; a file that's
    // already fully on disk needs none.
    if (!file.done && !t.done) unquiesce(t, `need "${file.name}"`);
    else if (servedContentComplete(t)) quiesce(t, "file complete");
  } catch (e) {
    console.warn(
      `[torrent] scoping failed for ${t.infoHash.slice(0, 8)}…:`,
      e && e.message,
    );
  }
};

// Remove a torrent with a tracked teardown (see `removing`), so re-adds wait.
const removeTorrent = (infoHash) =>
  new Promise((resolve) => {
    const cl = clientInstance;
    const t = cl && cl.torrents.find((x) => x.infoHash === infoHash);
    if (!t) return resolve(false);
    perf.flush(infoHash, "removed");
    const p = new Promise((done) => {
      try {
        cl.remove(infoHash, { destroyStore: true }, (err) => {
          if (err)
            console.warn(
              `[torrent] destroyStore failed for ${infoHash.slice(0, 8)}…:`,
              err.message,
            );
          done();
        });
      } catch {
        done();
      }
    });
    removing.set(infoHash, p);
    p.finally(() => {
      if (removing.get(infoHash) === p) removing.delete(infoHash);
    });
    torrentAccess.delete(infoHash);
    p.then(() => resolve(true));
  });

// How much of the FILE we're actually serving has arrived, 0..1 (null when we
// aren't scoped to a file yet). `t.progress` can't answer this: it spans the
// whole torrent — so a 2 GB movie inside a 110 GB pack tops out near 2% — and
// it counts partly-arrived pieces across everything, which is what made the
// admin bar leap ahead early and then never land. Bytes over the served file's
// piece range, read off the bitfield (which, unlike the File.downloaded getter,
// can't throw out of the piece picker).
const servedFileProgress = (t) => {
  const file = t && t._auroraFile;
  if (!t || !file || !file.length || !t.bitfield || !t.pieceLength) return null;
  try {
    const first = Math.floor(file.offset / t.pieceLength);
    const last = Math.floor((file.offset + file.length - 1) / t.pieceLength);
    let have = 0;
    let total = 0;
    for (let i = first; i <= last; i++) {
      const len = i === t.pieces.length - 1 ? t.lastPieceLength : t.pieceLength;
      total += len;
      if (t.bitfield.get(i)) {
        have += len;
        continue;
      }
      const piece = t.pieces[i];
      if (!piece) {
        have += len;
        continue;
      } // nulled = completed
      const missing = typeof piece.missing === "number" ? piece.missing : len;
      have += Math.max(0, len - missing);
    }
    return total > 0 ? Math.min(1, have / total) : null;
  } catch {
    return null;
  }
};

// Lightweight view of what the streaming client is holding (admin).
const listTorrents = () => {
  const cl = clientInstance;
  if (!cl) return [];
  return cl.torrents.map((t) => ({
    infoHash: t.infoHash,
    name: t.name || null,
    files: t.files ? t.files.length : 0,
    pieces: t.pieces ? t.pieces.length : 0,
    progress: t.progress || 0,
    peers: t.numPeers || 0,
    downloadSpeed: t.downloadSpeed || 0,
    done: !!t.done,
    quiesced: !!t._auroraQuiesced,
    lastAccess: torrentAccess.get(t.infoHash) || 0,
  }));
};

// De-dupe concurrent readyTorrent calls for the same infoHash (two profiles
// opening the same stream, or the buffering poll racing the video request) so
// they share ONE add instead of racing into a duplicate-add error.
const readying = new Map(); // infoHash -> Promise<torrent>
const readyTorrent = (infoHash) => {
  if (!gate.enabled()) return Promise.reject(gate.offError());
  touchTorrent(infoHash); // mark in-use so the eviction sweeper leaves it alone
  const inflight = readying.get(infoHash);
  if (inflight) return inflight;
  const p = _readyTorrent(infoHash);
  readying.set(infoHash, p);
  // (.finally returns a promise of its own that rejects with p: left alone it
  // was the "[unhandledRejection] Timed out finding peers" in the log)
  p.finally(() => {
    if (readying.get(infoHash) === p) readying.delete(infoHash);
  }).catch(() => {});
  // The map's reference has no consumer of its own — without this, a shared
  // rejection ("Timed out finding peers") also fires as an unhandledRejection
  // even though every real caller handled it.
  p.catch(() => {});
  return p;
};

// Pick the video file: the given index, else the largest video file.
const pickVideoFile = (torrent, fileIdx) => {
  const videos = torrent.files.filter((f) =>
    VIDEO_EXT.includes(path.extname(f.name).toLowerCase()),
  );
  if (typeof fileIdx === "number" && torrent.files[fileIdx]) {
    const f = torrent.files[fileIdx];
    if (VIDEO_EXT.includes(path.extname(f.name).toLowerCase())) return f;
  }
  return (
    videos.sort((a, b) => b.length - a.length)[0] || torrent.files[0] || null
  );
};

// A subtitle file's language, read from its name, and its flags:
// a language NAME anywhere in the path ("Subs/3_Hebrew.srt"), or a code as
// one of the last two words of the file name ("Movie.2019.1080p.heb.srt",
// "Movie.en.forced.srt") — never a code found mid-title ("It.Follows").
const subtitleFileName = (name) => {
  const subnames = require("./subnames");
  const base = path.basename(name, path.extname(name));
  const words = String(name).split(/[\/._\-\s()[\]]+/).filter(Boolean);
  const own = base.split(/[._\-\s()[\]]+/).filter(Boolean);
  let lang = null;
  for (let i = words.length - 1; i >= 0 && !lang; i--) {
    if (words[i].length > 3 && !/^\d+$/.test(words[i])) lang = subnames.normLang(words[i]);
  }
  for (const w of own.slice(-2).reverse()) {
    if (lang) break;
    if (/^[a-z]{2,3}$/i.test(w)) lang = subnames.normLang(w);
  }
  const sdh = /(?:^|[^a-z])(?:sdh|cc|hi)(?:[^a-z]|$)/i.test(base) && !(lang && lang.code === "hi");
  const forced = /(?:^|[^a-z])forced(?:[^a-z]|$)/i.test(base);
  if (!lang) return { label: base.slice(0, 40), lang: null, sdh, forced };
  const n = subnames.subtitleName({ language: lang.code, sdh, forced }, null);
  return { label: n.label, lang: n.lang, sdh, forced };
};

// Subtitle files inside the torrent, as playable tracks.
const torrentSubtitles = (torrent, infoHash) => {
  const subs = [];
  torrent.files.forEach((f, i) => {
    const ext = path.extname(f.name).toLowerCase();
    if (ext === ".srt" || ext === ".vtt" || ext === ".ass" || ext === ".ssa") {
      // named by the language its file name says ("2_English.srt",
      // "Movie.heb.srt", "Subs/Hebrew.srt"), as the library's sidecars are
      const named = subtitleFileName(f.name);
      subs.push({
        label: named.label,
        ...(named.lang ? { lang: named.lang } : {}),
        ...(named.sdh ? { sdh: true } : {}),
        ...(named.forced ? { forced: true } : {}),
        url: `/stream/torrent/sub/${infoHash}/${i}`,
      });
    }
  });
  return require("./subnames").uniqueLabels(subs);
};

const clearCache = () => {
  STORE.data = { streams: {}, ids: {} };
  STORE.save();
};

// Synchronous peek for telemetry/admin: the client only if it already exists.
const clientIfLoaded = () => clientInstance;

// Build a magnet URI (+ tracker list) for an infoHash, combining any trackers
// Torrentio gave us for it with the strong public default set. Used by the
// download-to-server manager, which persists the result so it survives a
// restart (after which sourcesByHash is empty).
// The magnet handed to the DOWNLOAD engine (aria2). Streaming builds its own
// (see getSources/_readyTorrent) and keeps the list exactly as it is, because
// WebTorrent needs the wss:// entries to reach browser peers.
//
// ORDER MATTERS MORE THAN LENGTH here, measured 2026-07-27 by announcing to
// every tracker in the list: the first entry was dead, and aria2 worked through
// it before anything else — 22.3 seconds before the download had a single peer.
// Leading with the udp:// trackers (which answered in ~2.5s with 30-50 peers
// each) brought that to 0.8 seconds. The wss:// entries are dropped outright:
// only a browser can speak to a WebSocket tracker, so for aria2 they are pure
// waiting. Nothing is hardcoded as "dead" — trackers come back, and a short
// tracker timeout (see media/aria2.js) is what keeps a dead one cheap.
const magnetFor = (infoHash) => {
  const all = [
    ...new Set([...(sourcesByHash.get(infoHash) || []), ...DEFAULT_TRACKERS]),
  ];
  const usable = all.filter((t) => !t.startsWith("wss://"));
  const announce = [
    ...usable.filter((t) => t.startsWith("udp://")),
    ...usable.filter((t) => !t.startsWith("udp://")),
  ];
  const trParams = announce.map((t) => "tr=" + encodeURIComponent(t)).join("&");
  return { magnet: `magnet:?xt=urn:btih:${infoHash}&${trParams}`, announce };
};

module.exports = {
  preload,
  _loaded: () => !!WebTorrent,
  distrustBitfield,
  getClient,
  clientIfLoaded,
  magnetFor,
  servedFileProgress,
  touchTorrent,
  warmTorrent,
  resolveId,
  getSources,
  getSubtitles,
  getSubtitleSources,
  fetchSubtitleAsVtt,
  readyTorrent,
  pickVideoFile,
  scopeToFile,
  recoveringStream,
  removeTorrent,
  listTorrents,
  torrentSubtitles,
  clearCache,
  VIDEO_EXT,
  CACHE_DIR,
  // Test-only: the metadata-cache mechanics (see test/torrent-metadata-cache).
  _internals: {
    saveBitfield,
    loadStartupBitfield,
    bitfieldPath,
    metadataCachePath,
    readCachedMetadata,
    saveMetadata,
    sweepMetadataCache,
    MAX_CACHED_TORRENTS,
    withHistory,
    liveStreams,
    pruneStreams,
    lastAccessOf: (infoHash) => torrentAccess.get(infoHash) || 0,
    STORE,
    STREAMS_TTL,
    STREAMS_V,
    valueScore,
    rankList,
    toStream,
  },
};
