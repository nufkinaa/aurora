// The download engine (src/media/aria2.js) without aria2: "torrents" whose
// files are real bytes on disk — the queue copies the finished one into the
// library — and whose numbers (bytes in, speed, people) the test sets.
const fs = require("fs");
const path = require("path");

// staging: the folder the torrents land in. fileProgress: aria2.js's own.
// speed / people: what a torrent reports until set() says otherwise.
// length / fill: a file's size, and the byte it is made of (else its number).
// keepBytes: purge() leaves the files (tests that read them afterwards).
module.exports = ({ staging, fileProgress, speed = 0, people = 0, length: defaultLength = 100000, fill: defaultFill = null, keepBytes = false }) => {
  const torrents = new Map();
  const byGid = new Map();
  const log = { added: [], removed: [], purged: [], selected: [], deselected: [], limits: [], hunts: [] };
  let seq = 0;
  const get = (h) => torrents.get(h);
  const live = (t) => !!(t && t.gid && byGid.has(t.gid));
  return {
    // ---- the test's side
    log,
    // names / lengths: one per file, else `files` files of `length` bytes.
    // reported: the length the engine SAYS (a big film without gigabytes on
    // disk). make(file, i): writes the file itself. meta: false = the
    // torrent's details are still being looked for, until meta().
    define(infoHash, { files = 1, length = defaultLength, ext = ".mkv", names = null, lengths = null, reported = null, fill = defaultFill, meta = true, make = null } = {}) {
      const list = Array.from({ length: names ? names.length : files }, (_, i) => {
        const file = path.join(staging, infoHash, names ? names[i] : `file${i + 1}${ext}`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        if (make) make(file, i);
        else fs.writeFileSync(file, Buffer.alloc(lengths ? lengths[i] : length, fill ?? i + 1));
        return { index: i + 1, path: file, length: reported || fs.statSync(file).size, completed: 0, selected: false };
      });
      torrents.set(infoHash, { infoHash, gid: null, files: list, speed, seeders: people, connections: people, state: "active", error: null, errorCode: null, meta, waiters: [] });
      return list[0].path;
    },
    set(infoHash, fileIndex, completed, over = {}) {
      const t = get(infoHash);
      const f = t.files.find((x) => x.index === fileIndex);
      if (completed != null) f.completed = completed === "all" ? f.length : completed;
      for (const k of ["speed", "seeders", "connections", "state", "error", "errorCode", "arrived", "checking"]) if (over[k] != null) t[k] = over[k];
    },
    finish(infoHash) { const t = get(infoHash); t.files[0].completed = t.files[0].length; t.speed = 1000; },
    fail(infoHash, error) { const t = get(infoHash); t.state = "error"; t.error = error; },
    meta(infoHash) { const t = get(infoHash); t.meta = true; for (const w of t.waiters.splice(0)) w.resolve(); },
    isLive: (infoHash) => live(get(infoHash)),
    gidOf: (infoHash) => (get(infoHash) || {}).gid,
    selectedOf: (infoHash) => get(infoHash).files.filter((f) => f.selected).map((f) => f.index),
    reset() { torrents.clear(); byGid.clear(); for (const k of Object.keys(log)) log[k].length = 0; },

    // ---- the queue's side
    available: () => true,
    running: () => true,
    stagingDir: (h) => path.join(staging, h),
    fileProgress,
    add(magnet, infoHash, fileIndex) {
      const t = get(infoHash);
      if (!t) return Promise.reject(new Error(`unknown torrent ${infoHash}`));
      log.added.push(`${infoHash}#${fileIndex}`);
      const ready = () => {
        if (!live(t)) Object.assign(t, { gid: `gid${++seq}`, state: "active", error: null, errorCode: null });
        byGid.set(t.gid, t);
        t.files.find((f) => f.index === fileIndex).selected = true;
        return t.gid;
      };
      if (t.meta) return Promise.resolve().then(ready);
      log.hunts.push(infoHash);
      return new Promise((resolve, reject) => t.waiters.push({ resolve: () => resolve(ready()), reject }));
    },
    async status(gid) {
      const t = byGid.get(gid);
      if (!t) throw new Error(`aria2.tellStatus: GID ${gid} is not found`);
      return {
        state: t.state, error: t.error, errorCode: t.errorCode, downloadSpeed: t.speed, peers: t.seeders || t.connections,
        seeders: t.seeders, connections: t.connections, infoHash: t.infoHash,
        arrived: t.arrived ?? t.files.reduce((n, f) => n + f.completed, 0), checking: !!t.checking,
        pieceLength: 16384, numPieces: 10, bitfield: "000",
        files: t.files.map((f) => ({ ...f })),
      };
    },
    async select(gid, fileIndex, wanted) {
      const t = byGid.get(gid);
      if (!t) throw new Error("gone");
      t.files.find((f) => f.index === fileIndex).selected = !!wanted;
      (wanted ? log.selected : log.deselected).push(`${t.infoHash}#${fileIndex}`);
      return true;
    },
    async limit(gid, bps) { log.limits.push(`${gid}:${bps}`); return "OK"; },
    async peers() { return []; },
    async remove(gid) {
      const t = byGid.get(gid);
      if (!t) return;
      byGid.delete(gid);
      log.removed.push(t.infoHash);
    },
    async removeByInfoHash(infoHash) {
      const t = get(infoHash);
      if (!t) return 0;
      for (const w of t.waiters.splice(0)) w.reject(new Error("the download was removed before its details arrived"));
      if (live(t)) { byGid.delete(t.gid); log.removed.push(infoHash); }
      return 1;
    },
    async purge(infoHash) {
      log.purged.push(infoHash);
      if (!keepBytes) fs.rmSync(path.join(staging, infoHash), { recursive: true, force: true });
    },
    applyEnginePlan: async () => ({ applied: true }),
  };
};
