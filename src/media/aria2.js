// The download engine: an aria2c daemon, driven over its JSON-RPC API. It owns the
// daemon and the RPC and knows nothing about jobs or the library
// (media/downloads.js).
//
// aria2 and not the in-process WebTorrent client, because only it answers honestly
// how much of ONE file of a pack is on disk (`files[].completedLength`) and whether
// it is finished (`status`): WebTorrent's bitfield missed 300+ pieces that were
// intact in its own store, so progress went backwards and froze.
const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const config = require("../config");

// One directory per torrent, under our own root — never shared with the
// streaming client's store, which is a different engine writing the same files.
const STAGING_ROOT = path.join(os.tmpdir(), "aurora-downloads");
const stagingDir = (infoHash) => path.join(STAGING_ROOT, infoHash);

// A fresh secret per boot: the RPC only listens on localhost, but anything else
// running on this machine shouldn't be able to drive our downloader.
const SECRET = crypto.randomBytes(16).toString("hex");
const PORT = config.ARIA2_PORT;
const ENDPOINT = `http://127.0.0.1:${PORT}/jsonrpc`;

const available = () => !!config.ARIA2;

// How many downloads aria2 itself may run, and how many peers each torrent may hold.
// Both follow the admin's "Downloads at once" (media/dlslots.js): room for that
// many, plus a second-source race, plus the metadata fetches; fewer peers per
// torrent as more torrents run.
const enginePlan = () => {
  const dlslots = require("./dlslots");
  const dlrace = require("./dlrace");
  const settings = require("../lib/settings");
  const race = dlrace.resolveConfig(config.DOWNLOAD_RACE);
  return dlslots.enginePlan(settings.data.maxActiveDownloads, race.enabled ? race.maxRaces : 0);
};

let proc = null;
let startup = null;

// The engine's options, as one list. Pure: `plan` is enginePlan(), `eng`
// config.json's "downloadEngine" (docs/downloads.md). Why (tools/dl-rig measures
// them):
//   --seed-time=0            upload while downloading, stop when complete
//   --bt-detach-seed-only    a torrent only seeding holds no download place
//   --disk-cache=64M         fewer, larger writes (the default is 16M)
//   --auto-save-interval=10  the resume file: a kill loses what came in since
//   --file-allocation        "falloc" catches a full disk at the start, but is
//                            unmeasured for a pack with one episode wanted: "none"
//   --bt-request-peer-speed-limit  below this speed it keeps asking for peers
//   the listening port       fixed: a port the firewall lets in reaches peers
//                            that cannot be called, often half a public swarm
const engineArgs = ({ plan, eng = {}, dataDir, port = PORT, secret = SECRET, stagingRoot = STAGING_ROOT, pid = process.pid }) => {
  const list = (v) => (Array.isArray(v) ? v : String(v || "").split(/[\s,]+/)).map((x) => String(x).trim()).filter(Boolean);
  const alloc = ["none", "prealloc", "trunc", "falloc"].includes(eng.fileAllocation) ? eng.fileAllocation : "none";
  const speed = /^\d+[KM]?$/i.test(String(eng.peerSpeedTarget || "")) ? String(eng.peerSpeedTarget) : "10M";
  const cache = /^\d+[KM]?$/i.test(String(eng.diskCache || "")) ? String(eng.diskCache) : "64M";
  const lport = Number(eng.listenPort);
  const dport = Number(eng.dhtListenPort || eng.listenPort);
  const dht = eng.dht !== false;
  const trackers = list(eng.trackers);
  return [
    "--enable-rpc",
    "--rpc-listen-all=false",              // localhost only
    `--rpc-listen-port=${port}`,
    `--rpc-secret=${secret}`,
    `--dir=${stagingRoot}`,
    `--stop-with-process=${pid}`,          // no orphan if the server dies (Windows has no process groups; works on Linux too)
    "--continue=true",                     // resume from the staging bytes after a restart
    "--seed-time=0",                       // we are not a seedbox
    "--bt-detach-seed-only=true",          // …and a seeding torrent never holds a download place
    "--bt-save-metadata=true",             // cache the .torrent…
    "--bt-load-saved-metadata=true",       // …so a second episode of a pack skips the metadata hunt
    `--file-allocation=${alloc}`,          // "none": preallocating a 4 GB pack stalls the add on Windows
    `--disk-cache=${cache}`,
    "--auto-save-interval=10",
    // Keep the DHT routing table between runs, or peer discovery starts cold every time.
    `--dht-file-path=${path.join(dataDir, "aria2", "dht.dat")}`,
    `--dht-file-path6=${path.join(dataDir, "aria2", "dht6.dat")}`,
    `--enable-dht=${dht}`,
    ...(dht ? ["--dht-entry-point=router.bittorrent.com:6881"] : ["--enable-dht6=false"]),
    ...(eng.peerExchange === false ? ["--enable-peer-exchange=false"] : []),
    ...(lport > 0 && lport < 65536 ? [`--listen-port=${lport}`] : []),
    ...(dport > 0 && dport < 65536 ? [`--dht-listen-port=${dport}`] : []),
    ...(trackers.length ? [`--bt-tracker=${trackers.join(",")}`] : []),
    ...(eng.excludeTrackers ? [`--bt-exclude-tracker=${list(eng.excludeTrackers).join(",")}`] : []),
    "--summary-interval=0",                // no periodic console noise…
    "--show-console-readout=false",        // …and no progress line every second per download in the server's log
    "--console-log-level=warn",
    `--max-concurrent-downloads=${plan.maxConcurrent}`,
    `--bt-max-peers=${plan.btMaxPeers}`,
    // A dead tracker must not hold up the start: with the default 60 s each, one
    // unreachable entry near the front of the list costs 22 seconds before a single peer
    // is found.
    "--bt-tracker-timeout=8",
    "--bt-tracker-connect-timeout=5",
    // Fetch the first and last pieces of the wanted file first. Progress for one file
    // inside a pack only moves when a whole PIECE of that file completes: 2 seconds with
    // this, 62 without.
    "--bt-prioritize-piece=head,tail",
    `--bt-request-peer-speed-limit=${speed}`, // keep asking for peers until it's genuinely fast
    "--follow-torrent=true",
  ];
};

const spawnDaemon = () => {
  const plan = enginePlan();
  const args = engineArgs({ plan, eng: config.DOWNLOAD_ENGINE || {}, dataDir: config.DATA_DIR });
  const child = spawn(config.ARIA2, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  child.stdout.on("data", (d) => {
    const line = String(d).trim();
    if (line) console.log(`[aria2] ${line.slice(0, 300)}`);
  });
  child.stderr.on("data", (d) => {
    const line = String(d).trim();
    if (line) console.warn(`[aria2] ${line.slice(0, 300)}`);
  });
  child.on("exit", (code) => {
    console.warn(`[aria2] daemon exited (code ${code})`);
    if (proc === child) { proc = null; startup = null; }
  });
  // (the program is not there any more, or was not let start: no "exit" follows)
  child.on("error", (e) => {
    console.warn(`[aria2] daemon could not be started: ${e.message}`);
    if (proc === child) { proc = null; startup = null; }
  });
  return child;
};

// Bring the daemon up (idempotent) and wait until the RPC answers.
const ensure = async () => {
  // "torrents": false — the daemon is never spawned (lib/torrentgate.js).
  // Every RPC goes through here, so nothing below can start it either.
  if (!require("../lib/torrentgate").enabled()) throw require("../lib/torrentgate").offError();
  if (!available()) throw new Error("aria2 is not installed on this server");
  if (proc && startup) return startup;
  fs.mkdirSync(STAGING_ROOT, { recursive: true });
  fs.mkdirSync(path.join(config.DATA_DIR, "aria2"), { recursive: true });
  const plan0 = enginePlan();
  proc = spawnDaemon();
  startup = (async () => {
    for (let i = 0; i < 60; i++) {
      try {
        const v = await call("aria2.getVersion");
        console.log(`[aria2] ready — version ${v.version}`);
        // Re-apply the persisted speed caps on EVERY spawn: any limit not set here would
        // silently die with the old process.
        try {
          const settings = require("../lib/settings");
          const dl = String(settings.data.aria2MaxDownload || "0");
          const ul = String(settings.data.aria2MaxUpload || "0");
          if (dl !== "0" || ul !== "0") {
            await call("aria2.changeGlobalOption", [
              { "max-overall-download-limit": dl, "max-overall-upload-limit": ul },
            ]);
            console.log(`[aria2] speed caps applied (down ${dl}, up ${ul})`);
          }
        } catch (err) {
          console.warn(`[aria2] could not apply speed caps: ${err.message}`);
        }
        // The concurrency plan is in the arg list already (spawnDaemon reads
        // the setting); say what this daemon was started with.
        console.log(`[aria2] up to ${plan0.maxConcurrent} downloads in the engine, ${plan0.btMaxPeers} peers per torrent`);
        return true;
      } catch {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    throw new Error("aria2 did not start (RPC never answered)");
  })();
  // A start that fails must not be the answer forever, or every later add and poll
  // fails until the process happens to exit. Kill it and forget it, and the next
  // caller spawns a fresh one.
  startup.catch(() => {
    console.warn("[aria2] start failed — the daemon will be respawned on the next request");
    shutdown();
  });
  return startup;
};

// Is the running daemon answering? Never spawns one (the healer asks this).
const ping = () => {
  if (!proc) return Promise.reject(new Error("aria2 is not running"));
  return call("aria2.getVersion");
};

// Raw JSON-RPC. Everything below goes through here.
const call = async (method, params = []) => {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: crypto.randomBytes(6).toString("hex"),
      method,
      params: [`token:${SECRET}`, ...params],
    }),
    signal: AbortSignal.timeout(15000),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
};

const rpc = async (method, params) => {
  await ensure();
  return call(method, params);
};

// ---------- downloads ----------

// A magnet arrives as TWO downloads: aria2 first fetches the torrent's details under
// one GID, a placeholder it names "[METADATA]<hash>", and then follows it with the
// real download under another. Only the second one has the files. (Not to be told
// from a file extension: the placeholder has no ".torrent" suffix.)
const isMetadataPlaceholder = (files) =>
  files.length === 1 && /\[METADATA\]/i.test(files[0].path || "");

// Adds that haven't registered their infoHash yet: infoHash -> Promise<gid>. Two
// episodes of one pack are requested in the same tick, and aria2 refuses a second
// add of the same torrent ("InfoHash … is already registered"), so the second caller
// waits for the first and joins it.
const adding = new Map();

// aria2 refuses a torrent whose files lie there without its .aria2 file ("Download was
// canceled in order to prevent your file from being truncated"): a complete one has none
// any more, one that was killed in its first seconds has none yet. Told to check the
// pieces first, it carries on with what is there.
const withoutControlFile = (dir) => {
  const names = fs.readdirSync(dir).filter((f) => !/\.torrent$/i.test(f));
  return names.length > 0 && !names.some((f) => /\.aria2$/i.test(f));
};

// Start (or join) the download of one torrent, wanting `fileIndex` (1-based, as
// aria2 numbers files). Returns the GID of the real torrent download.
// NOT an async function on purpose: the in-flight entry has to be registered in the
// same tick as the call, or a second episode of the pack adds the torrent again,
// which aria2 rejects.
// `opts.metaTimeoutMs`: how long to wait for the details (default 5 min). The queue
// passes a longer one: its stall rules decide when a copy is dead, and
// removeByInfoHash ends the wait.
const add = (magnet, infoHash, fileIndex, opts = {}) => {
  const joined = adding.get(infoHash);
  if (joined) return joined.then((gid) => select(gid, fileIndex, true).then(() => gid));

  const p = (async () => {
    // Already downloading this torrent (a sibling episode from an earlier
    // request)? Join it rather than adding a duplicate.
    const existing = await findByInfoHash(infoHash);
    if (existing) return existing;

    const dir = stagingDir(infoHash);
    fs.mkdirSync(dir, { recursive: true });
    const started = Date.now();
    const gid = await rpc("aria2.addUri", [[magnet], {
      dir,
      "select-file": String(fileIndex),
      "bt-save-metadata": "true",
      ...(withoutControlFile(dir) ? { "check-integrity": "true" } : {}),
    }]);

    // Wait out the metadata phase and return the GID that actually has files.
    const deadline = Date.now() + (opts.metaTimeoutMs > 0 ? opts.metaTimeoutMs : 5 * 60 * 1000);
    for (;;) {
      const st = await rpc("aria2.tellStatus", [gid, ["status", "followedBy", "errorMessage", "files"]]);
      if (st.followedBy && st.followedBy.length) return st.followedBy[0];
      if (st.status === "error") {
        throw new Error(st.errorMessage || "aria2 could not fetch the torrent details");
      }
      // Taken away while its details were still being looked for (removeByInfoHash).
      // Without this the loop would keep asking about a dead download for 5 minutes.
      if (st.status === "removed") throw new Error("the download was removed before its details arrived");
      // A cached .torrent (bt-load-saved-metadata) means there was never a
      // placeholder to follow — this GID is already the real download.
      if (st.files && st.files.length && !isMetadataPlaceholder(st.files)) return gid;
      if (Date.now() > deadline) throw new Error(`no peers had the torrent details after ${Math.round((deadline - started) / 60000)} minutes`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  })();

  adding.set(infoHash, p);                    // synchronous: see the note above
  // (.catch: `finally` returns a NEW promise that rejects with p)
  p.finally(() => { if (adding.get(infoHash) === p) adding.delete(infoHash); }).catch(() => {});

  // Make sure this caller's file is selected even when it joined an add that was
  // started for a different episode.
  return p.then((gid) => select(gid, fileIndex, true).catch(() => {}).then(() => gid));
};

// Which of our downloads is this torrent, if any? Skips the [METADATA]
// placeholder, which carries the same infoHash but has no files to select.
const findByInfoHash = async (infoHash) => {
  const wanted = String(infoHash).toLowerCase();
  const lists = await Promise.all([
    rpc("aria2.tellActive", [["gid", "infoHash", "files"]]).catch(() => []),
    rpc("aria2.tellWaiting", [0, 1000, ["gid", "infoHash", "files"]]).catch(() => []),
  ]);
  for (const d of lists.flat()) {
    if (!d.infoHash || String(d.infoHash).toLowerCase() !== wanted) continue;
    if (isMetadataPlaceholder(d.files || [])) continue;
    return d.gid;
  }
  return null;
};

// Add (or drop) a file from what this download is fetching. aria2 takes the complete
// list every time, so read the current selection and adjust it. A new list makes it
// start the download over, everybody it was connected to let go: so none is sent when
// nothing is left to change by it, the file that is wanted already is, or the one to
// drop is complete.
//
// One change at a time PER DOWNLOAD: two episodes of a pack joining at once would
// read the same selection, and the second write would drop the first episode, which
// then sits at 0% for good.
const selecting = new Map(); // gid -> the last change's promise
const select = (gid, fileIndex, wanted) => {
  const prev = selecting.get(gid) || Promise.resolve();
  const next = prev.catch(() => {}).then(() => selectNow(gid, fileIndex, wanted));
  selecting.set(gid, next);
  next.finally(() => { if (selecting.get(gid) === next) selecting.delete(gid); }).catch(() => {});
  return next;
};
const selectNow = async (gid, fileIndex, wanted) => {
  const files = await rpc("aria2.getFiles", [gid]);
  const chosen = new Set(
    files.filter((f) => f.selected === "true").map((f) => Number(f.index))
  );
  const mine = files.find((f) => Number(f.index) === Number(fileIndex));
  const done = !!mine && Number(mine.completedLength) >= Number(mine.length);
  if (chosen.has(Number(fileIndex)) === !!wanted || (!wanted && done)) return true;
  if (wanted) chosen.add(Number(fileIndex));
  else chosen.delete(Number(fileIndex));
  if (!chosen.size) return false;            // nothing left to want
  await rpc("aria2.changeOption", [gid, { "select-file": [...chosen].sort((a, b) => a - b).join(",") }]);
  return true;
};

// Everything media/downloads.js needs to know about a running download, with the
// numbers already turned into the shapes it uses.
const status = async (gid) => {
  const st = await rpc("aria2.tellStatus", [gid, [
    "status", "errorCode", "errorMessage", "downloadSpeed", "connections", "numSeeders", "files", "infoHash",
    "pieceLength", "numPieces", "bitfield", "completedLength", "verifiedLength", "verifyIntegrityPending",
  ]]);
  return {
    state: st.status,                                   // active | waiting | paused | complete | error | removed
    error: st.errorMessage || null,
    // aria2's exit-status number once it stopped ("9": not enough disk
    // space…) — media/dlfallback.js classifyError reads it
    errorCode: st.errorCode != null && st.errorCode !== "" ? Number(st.errorCode) : null,
    pieceLength: Number(st.pieceLength || 0),
    numPieces: Number(st.numPieces || 0),
    bitfield: st.bitfield || null,
    downloadSpeed: Number(st.downloadSpeed || 0),
    // (they come as text, and "0" is a text like any other)
    peers: Number(st.numSeeders) || Number(st.connections) || 0,
    // The two numbers `peers` is made of, kept apart: "connected to someone"
    // and "connected to someone who HAS the file" are different questions.
    seeders: Number(st.numSeeders || 0),
    connections: Number(st.connections || 0),
    infoHash: st.infoHash || null,
    // Bytes in, the pieces still under way too: a file's own `completed` counts whole ones only.
    arrived: Number(st.completedLength || 0),
    checking: !!st.verifiedLength || st.verifyIntegrityPending === "true", // the pieces on disk, before it goes on
    files: (st.files || []).map((f) => ({
      index: Number(f.index),
      path: f.path,
      length: Number(f.length),
      completed: Number(f.completedLength),
      selected: f.selected === "true",
    })),
  };
};

// One file's progress within a download. `null` when the download doesn't know that
// index (removed, or metadata not in yet).
const fileProgress = (st, fileIndex) => {
  const f = st.files.find((x) => x.index === Number(fileIndex));
  if (!f || !f.length) return null;
  return { ...f, fraction: Math.min(1, f.completed / f.length) };
};

// Hold a download back (pre-empting, media/dlprio.js) or let it go again: aria2's
// per-download speed limit works on a RUNNING download, which keeps its peers and
// its place, where a pause would drop them. 0 = no limit.
const limit = (gid, bps) => rpc("aria2.changeOption", [gid, { "max-download-limit": String(Math.max(0, Math.floor(Number(bps) || 0))) }]);

// Who a download is connected to, with what each of them has (bitfields):
// media/dlhealth.js availability() works out from this whether the people connected
// even have the pieces still missing.
const peers = (gid) => rpc("aria2.getPeers", [gid]);

// Stop a download and forget it. The bytes on disk are left alone — deciding
// whether they're still wanted belongs to the queue (see purge).
const remove = async (gid) => {
  try { await rpc("aria2.forceRemove", [gid]); } catch {}
  try { await rpc("aria2.removeDownloadResult", [gid]); } catch {}
};

// Stop EVERYTHING aria2 holds for a torrent, the "[METADATA]" placeholder included:
// the only thing there is while the details are being looked for (and which add()
// has not returned a GID for yet).
const removeByInfoHash = async (infoHash) => {
  if (!proc) return 0;
  const wanted = String(infoHash).toLowerCase();
  const lists = await Promise.all([
    rpc("aria2.tellActive", [["gid", "infoHash"]]).catch(() => []),
    rpc("aria2.tellWaiting", [0, 1000, ["gid", "infoHash"]]).catch(() => []),
  ]);
  let n = 0;
  for (const d of lists.flat()) {
    if (!d.infoHash || String(d.infoHash).toLowerCase() !== wanted) continue;
    await remove(d.gid);
    n++;
  }
  return n;
};

// Delete a torrent's staging bytes. Called only once nothing wants them.
const purge = async (infoHash) => {
  const dir = stagingDir(infoHash);
  try {
    await fs.promises.rm(dir, { recursive: true, force: true });
    console.log(`[aria2] purged staging for ${String(infoHash).slice(0, 8)}…`);
  } catch (e) {
    console.warn(`[aria2] could not purge ${dir}:`, e && e.message);
  }
};

// Diagnostics for the admin panel.
const activeDownloads = async () => {
  if (!proc) return [];
  return rpc("aria2.tellActive", [[
    "gid", "infoHash", "status", "downloadSpeed", "connections", "numSeeders",
    "completedLength", "totalLength", "files",
  ]]).catch(() => []);
};

const shutdown = () => {
  if (!proc) return;
  try { proc.kill(); } catch {}
  proc = null;
  startup = null;
};
// --stop-with-process covers a hard kill; this is the tidy path.
process.on("exit", shutdown);

// A server that is asked to stop lets aria2 stop itself first: aria2.forceShutdown
// writes every unfinished download's resume file (.aria2) on the way out, where a
// kill loses whatever came in since the last periodic save. lib/shutdown.js gives
// the hooks a few seconds; the kill in shutdown() still follows.
const rawCall = (method) => new Promise((resolve, reject) => {
  const body = JSON.stringify({ jsonrpc: "2.0", id: "stop", method, params: [`token:${SECRET}`] });
  const req = require("http").request({ host: "127.0.0.1", port: PORT, path: "/jsonrpc", method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }, timeout: 2000 }, (res) => {
    let data = "";
    res.on("data", (d) => { data += d; });
    res.on("end", () => { try { const j = JSON.parse(data); j.error ? reject(new Error(j.error.message)) : resolve(j.result); } catch (e) { reject(e); } });
  });
  req.on("timeout", () => req.destroy(new Error("timed out")));
  req.on("error", reject);
  req.end(body);
});
const stopTidy = async () => {
  const child = proc;
  if (!child) return;
  const t0 = Date.now();
  // (plain http, not fetch: while the server stops, fetch's shared pool
  // answered "fetch failed" on the rig)
  try { await rawCall("aria2.forceShutdown"); } catch (e) {
    console.warn(`[aria2] could not ask the engine to stop by itself (${e && (e.cause && e.cause.code || e.message)}) — ending it`);
    return shutdown();
  }
  const exited = await new Promise((r) => {
    if (child.exitCode !== null) return r(true);
    const t = setTimeout(() => r(false), 3000);
    child.once("exit", () => { clearTimeout(t); r(true); });
  });
  console.log(`[aria2] engine stopped by itself in ${Date.now() - t0} ms${exited ? " (resume files written)" : " — still there after 3 s, ended"}`);
  shutdown();
};
try { require("../lib/shutdown").register("download engine", stopTidy); } catch {}

// ---------- global options (admin speed caps) ----------
// aria2.getGlobalOption / aria2.changeGlobalOption (there is no setGlobalOption).
// Values are aria2 strings: "0" = unlimited, "5M", "500K", or plain bytes/sec.
const getGlobalOptions = () => rpc("aria2.getGlobalOption", []);
const setGlobalLimits = ({ download, upload }) =>
  rpc("aria2.changeGlobalOption", [
    {
      ...(download != null ? { "max-overall-download-limit": String(download) } : {}),
      ...(upload != null ? { "max-overall-upload-limit": String(upload) } : {}),
    },
  ]);
// Daemon state without side effects: null when not running (the admin UI
// must not BOOT the daemon just to display a number).
const running = () => !!proc;

// Tell a RUNNING daemon the current plan ("Downloads at once" was changed). The
// global options cover downloads added from now on; the per-download call brings the
// ones already running to the same peer limit. Never spawns.
const applyEnginePlan = async () => {
  const plan = enginePlan();
  if (!proc) return { applied: false, ...plan };
  await call("aria2.changeGlobalOption", [{
    "max-concurrent-downloads": String(plan.maxConcurrent),
    "bt-max-peers": String(plan.btMaxPeers),
  }]);
  const live = await call("aria2.tellActive", [["gid"]]).catch(() => []);
  for (const d of live) {
    await call("aria2.changeOption", [d.gid, { "bt-max-peers": String(plan.btMaxPeers) }]).catch(() => {});
  }
  return { applied: true, ...plan };
};

module.exports = {
  available, ensure, add, status, fileProgress, select, remove, removeByInfoHash, purge, limit, peers, engineArgs,
  activeDownloads, shutdown, stagingDir, STAGING_ROOT,
  getGlobalOptions, setGlobalLimits, running, ping, applyEnginePlan,
  // Test-only: the rule that tells the real download apart from the metadata
  // placeholder. Getting this wrong parks every job at 0%, so it is pinned.
  _internals: { isMetadataPlaceholder, withoutControlFile },
};
