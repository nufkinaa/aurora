// Offline copies: who goes first, and that nothing waits without saying why
// (src/media/offline.js). elia, 2026-10-20, on his iPhone: "pressing the
// offline button on an episode and choosing Original just says 'Preparing on
// the server' and does not start the download". The cause: ONE slot for
// every copy — a play-ready copy made ahead of time after a download held it
// while it waited for viewers (or sat paused under them), and the person's
// ten-second repackaging queued behind it, saying nothing.
//
// Driven with a fake clock and fake ffmpeg processes (no real ffmpeg starts).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("node:events");

const cpuwork = require("../src/media/cpuwork");
const offline = require("../src/media/offline");
const scanner = require("../src/media/scanner");
const metadata = require("../src/media/metadata");
const config = require("../src/config");
const C = cpuwork._internals;
const O = offline._internals;

let pidSeq = 9000;
const resetOffline = () => (O._reset ? O._reset() : (O.jobs.clear(), (O.queue.length = 0)));
const tick = () => new Promise((r) => setImmediate(r));

// A library of fake files: hevc ones (an encode, or a remux on an HEVC
// device) and h264 MKVs (a remux anywhere).
const harness = async (fn) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-offq-"));
  const files = {};
  const meta = {};
  const add = (id, codec) => {
    const p = path.join(tmpDir, `${id}.mkv`);
    fs.writeFileSync(p, "x");
    files[id] = p;
    meta[p] = { duration: 600, width: 1920, height: 1080, video: { codec, bitDepth: codec === "hevc" ? 10 : 8 }, audioStreams: [{ codec: "ac3" }] };
  };
  add("hevcfilm0001", "hevc");
  add("hevcfilm0002", "hevc");
  add("hevcfilm0003", "hevc");
  add("h264mkv00001", "h264");
  add("h264mkv00002", "h264");
  const saved = { resolve: scanner.resolve, getCached: metadata.getCached, spawn: O.spawner.spawn, ffmpegAvailable: config.ffmpegAvailable, FFMPEG: config.FFMPEG, deps: { ...C.deps } };
  config.ffmpegAvailable = true;
  config.FFMPEG = config.FFMPEG || "ffmpeg";
  scanner.resolve = (id) => (files[id] ? { kind: "video", path: files[id] } : null);
  metadata.getCached = (p) => meta[p] || null;
  const spawned = [];
  O.spawner.spawn = (cmd, args) => {
    const c = new EventEmitter();
    c.pid = ++pidSeq;
    c.args = args;
    c.signals = [];
    c.stdout = new EventEmitter();
    c.stderr = new EventEmitter();
    c.file = args.find((a) => typeof a === "string" && path.isAbsolute(a) && a.startsWith(tmpDir) && a.endsWith(".mkv"));
    c.out = args[args.length - 1];
    c.copy = args.includes("copy");
    c.kill = (sig) => { c.signals.push(sig); setImmediate(() => { c.emit("exit", null, sig); c.emit("close", null); }); return true; };
    // the fake ffmpeg finishes: writes its output, exits 0
    c.finish = () => { fs.mkdirSync(path.dirname(c.out), { recursive: true }); fs.writeFileSync(c.out, "mp4"); c.emit("exit", 0, null); c.emit("close", 0); };
    c.fail = () => { c.emit("exit", 1, null); c.emit("close", 1); };
    spawned.push(c);
    return c;
  };
  const w = { now: 1e12, timers: [] };
  Object.assign(C.deps, {
    platform: "linux",
    cpus: () => 12,
    low: () => false,
    now: () => w.now,
    setTimeout: (f, ms) => { const t = { at: w.now + ms, f, live: true }; w.timers.push(t); return t; },
    clearTimeout: (t) => { if (t) t.live = false; },
    setPriority: () => {},
    ionice: () => {},
    kill: (child, sig) => { child.signals.push(sig); },
  });
  w.advance = async (ms) => {
    const end = w.now + ms;
    for (;;) {
      const due = w.timers.filter((t) => t.live && t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      due.live = false;
      w.now = due.at;
      due.f();
      await tick();
    }
    w.now = end;
    await tick();
  };
  C._reset();
  resetOffline();
  const logs = [];
  const quietLog = console.log;
  const quietWarn = console.warn;
  console.log = (...a) => logs.push(a.join(" "));
  console.warn = (...a) => logs.push(a.join(" "));
  const viewer = () => {
    const v = new EventEmitter();
    v.pid = ++pidSeq;
    v.kill = () => true;
    cpuwork.viewer.track(v, { kind: "ladder" });
    return { end: () => v.emit("exit", 0, null) };
  };
  const made = () => spawned.map((c) => `${path.basename(c.file || "?", ".mkv")}${c.copy ? ":copy" : ":encode"}`);
  try {
    await fn({ w, spawned, viewer, made, logs, files });
  } finally {
    console.log = quietLog;
    console.warn = quietWarn;
    for (const c of spawned) { try { fs.rmSync(c.out, { force: true }); fs.rmSync(c.out.replace(/\.part$/, ""), { force: true }); } catch {} }
    scanner.resolve = saved.resolve;
    metadata.getCached = saved.getCached;
    O.spawner.spawn = saved.spawn;
    config.ffmpegAvailable = saved.ffmpegAvailable;
    config.FFMPEG = saved.FFMPEG;
    Object.assign(C.deps, saved.deps);
    C._reset();
    resetOffline();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
};

const AHEAD = { keepMs: 6 * 86400000 }; // how preconvert.js asks
const HEVC = { hevc: true }; // an iPhone

test("Original (a repackaging) starts at once while a copy made ahead of time waits for viewers — the iPhone report", async () => {
  await harness(async ({ spawned, viewer, made }) => {
    const v = viewer(); // somebody is watching something being encoded
    offline.prepare("hevcfilm0001", "1080", {}, AHEAD); // the download just landed: a play-ready copy is asked for
    await tick();
    assert.equal(spawned.length, 0, "the made-ahead encode waits for the viewer");
    const st = offline.prepare("h264mkv00001", "original", {}); // the person on the phone: Original
    await tick();
    assert.deepEqual(made(), ["h264mkv00001:copy"], "the repackaging did not wait behind the encode");
    assert.equal(offline.status("h264mkv00001", "original").state, "working");
    assert.ok(st.state === "working" || st.state === "queued");
    spawned[0].finish();
    await tick();
    const done = offline.status("h264mkv00001", "original");
    assert.equal(done.state, "ready");
    assert.match(done.url, /^\/offline\/file\/h264mkv00001\?q=original$/);
    // and the made-ahead copy still waits, and says why
    const ahead = offline.status("hevcfilm0001", "1080");
    assert.equal(ahead.state, "queued");
    assert.equal(ahead.wait.reason, "viewers");
    v.end();
  });
});

test("an HEVC original on an HEVC device (iPhone) is a repackaging too, and does not wait behind a running encode", async () => {
  await harness(async ({ spawned, made }) => {
    offline.prepare("hevcfilm0001", "1080", {}, AHEAD);
    await tick();
    assert.deepEqual(made(), ["hevcfilm0001:encode"], "nobody watching: the made-ahead copy starts");
    offline.prepare("hevcfilm0002", "original", HEVC);
    await tick();
    assert.deepEqual(made(), ["hevcfilm0001:encode", "hevcfilm0002:copy"], "the repackaging runs beside it, in its own lane");
    assert.ok(spawned[1].args.join(" ").includes("-tag:v hvc1"));
    assert.deepEqual(spawned[0].signals, [], "the encode is left alone: it is not in the way");
  });
});

test("a person's encode sets aside a copy made ahead of time that is running, which then starts over after it", async () => {
  await harness(async ({ w, spawned, made, logs }) => {
    offline.prepare("hevcfilm0001", "1080", {}, AHEAD);
    await tick();
    assert.deepEqual(made(), ["hevcfilm0001:encode"]);
    offline.prepare("hevcfilm0002", "720", {}); // a person wants a 720p copy of another film
    await tick(); await tick();
    assert.deepEqual(spawned[0].signals, ["SIGKILL"], "the made-ahead encode is stopped");
    assert.ok(logs.some((l) => /setting aside the copy made ahead of time/.test(l)), "and the log says so");
    await w.advance(1000);
    assert.deepEqual(made(), ["hevcfilm0001:encode", "hevcfilm0002:encode"], "the person's starts in its place");
    assert.equal(offline.status("hevcfilm0001", "1080").state, "queued", "set aside is not failed");
    spawned[1].finish();
    await w.advance(1000);
    assert.deepEqual(made(), ["hevcfilm0001:encode", "hevcfilm0002:encode", "hevcfilm0001:encode"], "then the made-ahead one again");
  });
});

test("a person who asks while a copy made ahead of time waits for its place goes first when the place comes", async () => {
  await harness(async ({ w, viewer, made }) => {
    const v = viewer();
    offline.prepare("hevcfilm0001", "1080", {}, AHEAD);
    offline.prepare("hevcfilm0002", "480", {});
    await tick();
    const st = offline.status("hevcfilm0002", "480");
    assert.equal(st.state, "queued");
    assert.equal(st.wait.reason, "viewers", "it says why it waits");
    assert.match(st.wait.text, /converting somebody's stream/);
    v.end();
    await w.advance(cpuwork.QUIET_MS + 100);
    assert.deepEqual(made(), ["hevcfilm0002:encode"], "the person's copy got the place, not the one made ahead");
  });
});

test("asking for the very copy that is being made ahead of time makes it the person's: it goes first", async () => {
  await harness(async ({ w, viewer, made }) => {
    const v = viewer();
    offline.prepare("hevcfilm0001", "1080", {}, AHEAD);
    offline.prepare("hevcfilm0002", "1080", {}, AHEAD);
    offline.prepare("hevcfilm0002", "1080", {}); // the person picks 1080p of the second one
    v.end();
    await w.advance(cpuwork.QUIET_MS + 100);
    assert.deepEqual(made(), ["hevcfilm0002:encode"]);
  });
});

test("two people's copies: the second says it is behind another one, and how many are before it", async () => {
  await harness(async ({ made }) => {
    offline.prepare("hevcfilm0001", "720", {});
    offline.prepare("hevcfilm0002", "720", {});
    offline.prepare("hevcfilm0003", "720", {});
    await tick();
    assert.deepEqual(made(), ["hevcfilm0001:encode"]);
    const second = offline.status("hevcfilm0002", "720");
    assert.equal(second.wait.reason, "behind");
    assert.match(second.wait.text, /another copy is being made/);
    const third = offline.status("hevcfilm0003", "720");
    assert.match(third.wait.text, /1 more before yours/);
  });
});

test("cancel: a queued copy leaves the line, a running one is stopped, and a made-ahead copy is not cancelled by a person", async () => {
  await harness(async ({ w, spawned, made }) => {
    offline.prepare("hevcfilm0001", "720", {});
    offline.prepare("hevcfilm0002", "720", {});
    await tick();
    assert.equal(offline.cancel("hevcfilm0002", "720").cancelled, true);
    assert.equal(offline.status("hevcfilm0002", "720").state, "idle", "gone from the queue");
    assert.equal(offline.cancel("hevcfilm0001", "720").cancelled, true);
    await tick(); await tick();
    assert.deepEqual(spawned[0].signals, ["SIGKILL"], "the running one is stopped");
    assert.equal(offline.status("hevcfilm0001", "720").state, "idle");
    assert.ok(!fs.existsSync(spawned[0].out), "no half-made file is left");
    // a made-ahead copy a person also asked for: the person's cancel hands it back to the background
    offline.prepare("hevcfilm0003", "1080", {}, AHEAD);
    offline.prepare("hevcfilm0003", "1080", {});
    await w.advance(1000);
    const n = spawned.length;
    assert.equal(offline.cancel("hevcfilm0003", "1080").cancelled, false);
    assert.equal(spawned.length, n);
    assert.deepEqual(spawned[n - 1].signals, [], "it carries on");
    // two people want the same copy: one cancel does not stop the other's
    offline.prepare("h264mkv00002", "original", {});
    offline.prepare("h264mkv00002", "original", {});
    await tick();
    assert.equal(offline.cancel("h264mkv00002", "original").cancelled, false);
    assert.equal(offline.status("h264mkv00002", "original").state, "working");
    assert.equal(offline.cancel("h264mkv00002", "original").cancelled, true);
    assert.deepEqual(made().slice(-1), ["h264mkv00002:copy"]);
  });
});

test("cancel: a device that asked twice (it paused, its line was gone) is one, and a wish's copy is nobody's once the wish is gone", async () => {
  await harness(async ({ spawned }) => {
    const phone = { who: "phone" }, laptop = { who: "laptop" };
    offline.prepare("hevcfilm0001", "720", {}, phone);
    offline.prepare("hevcfilm0001", "720", {}, phone);
    offline.prepare("hevcfilm0001", "720", {}, laptop);
    await tick();
    assert.equal(offline.cancel("hevcfilm0001", "720", {}, phone).cancelled, false, "the laptop waits still");
    assert.equal(offline.cancel("hevcfilm0001", "720", {}, phone).cancelled, false, "and is not counted out by a phone that says it twice");
    assert.equal(offline.cancel("hevcfilm0001", "720", {}, laptop).cancelled, true);
    await tick(); await tick();
    assert.deepEqual(spawned[0].signals, ["SIGKILL"]);
    // a wish keeps its copy for days, but nobody made it ahead of time
    const wish = { who: "wish:a", keepMs: 3 * 24 * 3600 * 1000, person: true };
    offline.prepare("hevcfilm0002", "720", {}, wish);
    await tick();
    assert.equal(offline.cancel("hevcfilm0002", "720", {}, { who: "wish:a" }).cancelled, true);
    await tick(); await tick();
    assert.deepEqual(spawned[1].signals, ["SIGKILL"], "the server does not encode a film for a wish that is gone");
    // both: the one who asked by hand has it still
    offline.prepare("hevcfilm0003", "720", {}, wish);
    offline.prepare("hevcfilm0003", "720", {}, phone);
    assert.equal(offline.cancel("hevcfilm0003", "720", {}, { who: "wish:a" }).cancelled, false);
    assert.equal(offline.status("hevcfilm0003", "720").state, "queued");
  });
});

test("a copy that failed can be asked for again, and one the sweep removed is made again", async () => {
  await harness(async ({ spawned }) => {
    offline.prepare("h264mkv00001", "original", {});
    await tick();
    spawned[0].fail();
    await tick();
    assert.equal(offline.status("h264mkv00001", "original").state, "error");
    offline.prepare("h264mkv00001", "original", {});
    await tick();
    assert.equal(spawned.length, 2, "asked again: tried again (it used to answer the old error until a restart)");
    spawned[1].finish();
    await tick();
    const ready = offline.status("h264mkv00001", "original");
    assert.equal(ready.state, "ready");
    fs.rmSync(spawned[1].out.replace(/\.part$/, "")); // the sweep cleared it
    assert.equal(offline.status("h264mkv00001", "original").state, "idle", "not 'ready' with nothing behind it");
    offline.prepare("h264mkv00001", "original", {});
    await tick();
    assert.equal(spawned.length, 3, "made again");
  });
});

test("a film with more in its index than room was kept for is made once more the old way, never handed out broken", async (t) => {
  await harness(async ({ spawned, files }) => {
    const { statSync } = fs;
    fs.statSync = (p, ...a) => { const st = statSync(p, ...a); if (p === files.h264mkv00001) st.size = 3 * 1024 ** 3; return st; };
    t.after(() => { fs.statSync = statSync; });
    const facts = metadata.getCached(files.h264mkv00001);
    facts.video.fps = 24;
    offline.prepare("h264mkv00001", "original", {});
    await tick();
    assert.ok(spawned[0].args.includes("-moov_size"));
    spawned[0].stderr.emit("data", "[mp4 @ 0x4] reserved_moov_size is too small, needed 62385 additional\nError writing trailer: Invalid argument\n");
    spawned[0].finish(); // (ffmpeg 6 ends with 0 all the same)
    await tick(); await tick();
    assert.equal(offline.status("h264mkv00001", "original").state, "working");
    assert.ok(spawned[1].args.includes("+faststart") && !spawned[1].args.includes("-moov_size"));
    spawned[1].finish();
    await tick();
    assert.equal(offline.status("h264mkv00001", "original").state, "ready");
  });
});

test("the film's drive drops out half way: ffmpeg ends as if all were well, but nobody is given half a film", async () => {
  await harness(async ({ spawned }) => {
    offline.prepare("h264mkv00001", "original", {});
    await tick();
    for (let i = 0; i < 100; i++) spawned[0].stderr.emit("data", "[h264 @ 0x1] error while decoding MB 20 30, bytestream -7\n");
    spawned[0].stderr.emit("data", "[matroska,webm @ 0x15a1ab00] Read error\nError demuxing input file 0: Input/output error\n/m/a.mkv: Input/output error\n");
    spawned[0].finish();
    await tick();
    const st = offline.status("h264mkv00001", "original");
    assert.equal(st.state, "error");
    assert.match(st.error, /could not be read to its end/);
    assert.ok(!fs.existsSync(spawned[0].out));
  });
});

test("a season asked for in one go: each had room when it was asked for, but not all of them — the disk is not filled to the brim", async (t) => {
  await harness(async ({ spawned }) => {
    const GB = 1024 ** 3;
    let free = 12 * GB;
    const { statfsSync } = fs;
    fs.statfsSync = () => ({ bavail: free, bsize: 1 });
    t.after(() => { fs.statfsSync = statfsSync; });
    // (600 s at 720p: about 170 MB; five gigabytes always stay free)
    offline.prepare("hevcfilm0001", "720", {});
    offline.prepare("hevcfilm0002", "720", {});
    await tick();
    assert.equal(offline.status("hevcfilm0002", "720").state, "queued");
    free = 5.1 * GB; // the first one took what there was
    spawned[0].finish();
    await tick();
    assert.equal(spawned.length, 1, "the second is not begun");
    const st = offline.status("hevcfilm0002", "720");
    assert.equal(st.state, "error");
    assert.match(st.error, /short on disk space/);
    free = 12 * GB;
    offline.prepare("hevcfilm0002", "720", {});
    await tick();
    assert.equal(offline.status("hevcfilm0002", "720").state, "working", "asked again once there is room");
  });
});

test("the server is restarted while a phone and a wish wait for their copies: both are made after it, nobody is told they failed, and what is made ahead of time comes after them", async (t) => {
  const shutdown = require("../src/lib/shutdown")._internals.state;
  t.after(() => { shutdown.stopping = false; scanner.index.scannedAt = null; });
  await harness(async ({ spawned }) => {
    scanner.index.scannedAt = Date.now();
    offline.prepare("h264mkv00001", "original", {}, { who: "phone" });
    offline.prepare("hevcfilm0001", "720", {}, { who: "wish:a", person: true, keepMs: 3 * 24 * 3600 * 1000 });
    offline.prepare("hevcfilm0002", "720", {}, { who: "phone" });
    offline.prepare("hevcfilm0002", "480", {}, { who: "phone" });
    offline.cancel("hevcfilm0002", "480", {}, { who: "phone" });
    offline.prepare("h264mkv00002", "original", {}, AHEAD);
    await tick();
    assert.deepEqual(spawned.length, 2);
    // the signal goes to the server and to its ffmpegs alike
    shutdown.stopping = true;
    for (const c of spawned) c.emit("close", 255);
    assert.equal(offline.status("h264mkv00001", "original").state, "working", "a question that slips in between is not answered with a failure");
    assert.equal(spawned.length, 2, "nothing new is begun");
    resetOffline(); // (what is in memory is gone)
    shutdown.stopping = false;
    scanner.index.scannedAt = null;
    assert.equal(offline.status("h264mkv00001", "original").state, "idle", "(the library is not read yet: the door holds such questions back)");
    scanner.index.scannedAt = Date.now();
    assert.equal(offline.status("h264mkv00001", "original").state, "working");
    assert.equal(spawned.length, 3);
    spawned[2].finish();
    await tick();
    assert.equal(offline.status("h264mkv00001", "original").state, "ready");
    assert.equal(offline.status("h264mkv00002", "original").state, "working", "the one made ahead of time: nobody asks for it a second time");
    assert.equal(O.jobs.get("h264mkv00002|original").ahead, true, "it still lets people go first");
    assert.equal(offline.status("hevcfilm0002", "720").state, "queued");
    assert.equal(offline.status("hevcfilm0002", "480").state, "idle", "what was cancelled stays so");
    // and each is still whose it was
    assert.equal(offline.cancel("hevcfilm0001", "720", {}, { who: "wish:a" }).cancelled, true);
    resetOffline();
    assert.equal(offline.status("hevcfilm0001", "720").state, "idle");
    assert.equal(offline.status("hevcfilm0002", "720").state, "queued");
  });
});

test("a virus scanner still reads the finished copy (Windows): it is ready when it has its name, and one that never gets it is a failure, not 'ready'", async (t) => {
  await harness(async ({ spawned }) => {
    const { renameSync } = fs;
    let held = 2;
    fs.renameSync = (...a) => { if (held-- > 0) throw Object.assign(new Error("EBUSY: resource busy or locked, rename"), { code: "EBUSY" }); return renameSync(...a); };
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const told = [];
      const off = offline.onReady((id) => told.push(id));
      offline.prepare("h264mkv00001", "original");
      spawned[0].finish();
      assert.equal(offline.status("h264mkv00001", "original").state, "working");
      assert.deepEqual(told, []);
      t.mock.timers.tick(250);
      t.mock.timers.tick(250);
      assert.equal(offline.status("h264mkv00001", "original").state, "ready");
      assert.deepEqual(told, ["h264mkv00001"]);

      held = Infinity;
      offline.prepare("h264mkv00002", "original");
      spawned[1].finish();
      for (let i = 0; i < 300; i++) t.mock.timers.tick(250);
      const st = offline.status("h264mkv00002", "original");
      assert.equal(st.state, "error");
      assert.match(st.error, /EBUSY/);
      assert.equal(told.length, 1);
      off();
    } finally {
      fs.renameSync = renameSync;
      t.mock.timers.reset();
    }
  });
});

test("an ffmpeg that cannot start, or goes silent, ends as a failure the phone can show — never 'working' for ever", async () => {
  await harness(async ({ spawned, logs }) => {
    const realSpawn = O.spawner.spawn;
    O.spawner.spawn = () => { throw new Error("spawn EAGAIN"); };
    offline.prepare("h264mkv00001", "original", {});
    O.spawner.spawn = realSpawn;
    const st = offline.status("h264mkv00001", "original");
    assert.equal(st.state, "error");
    assert.match(st.error, /EAGAIN/);
    offline.prepare("h264mkv00002", "original", {});
    await tick();
    assert.equal(spawned.length, 1, "the lane was freed: the next one runs");
    // (it is looked at every minute)
    const t0 = Date.now();
    for (let m = 0; m < offline.STALL_MS; m += 60e3) assert.deepEqual(O.checkStalls(t0 + m), []);
    assert.deepEqual(O.checkStalls(t0 + offline.STALL_MS + 1000), ["h264mkv00002|original"]);
    await tick(); await tick();
    const stuck = offline.status("h264mkv00002", "original");
    assert.equal(stuck.state, "error");
    assert.match(stuck.error, /stopped making progress/);
    assert.ok(logs.some((l) => /made no progress/.test(l)));
  });
});

test("the computer slept while a copy was made: the copy is not stopped for the hours it slept, and a silence after it still is", async () => {
  await harness(async ({ spawned }) => {
    offline.prepare("h264mkv00001", "original", {});
    await tick();
    const t0 = Date.now(), woke = t0 + 8 * 3600e3;
    assert.deepEqual(O.checkStalls(t0), []);
    assert.deepEqual(O.checkStalls(woke), [], "the first look after eight hours of sleep");
    assert.equal(offline.status("h264mkv00001", "original").state, "working");
    for (let m = 60e3; m < offline.STALL_MS; m += 60e3) assert.deepEqual(O.checkStalls(woke + m), []);
    assert.deepEqual(O.checkStalls(woke + offline.STALL_MS + 1000), ["h264mkv00001|original"]);
    assert.deepEqual(spawned[0].signals, ["SIGKILL"]);
    await tick(); await tick();
    O.checkStalls(); // (back to today)
  });
});

test("a person's encode running under a viewer says it is paused", async () => {
  await harness(async ({ viewer }) => {
    offline.prepare("hevcfilm0001", "720", {});
    await tick();
    const v = viewer(); // somebody starts watching: the encode is paused (Linux)
    const st = offline.status("hevcfilm0001", "720");
    assert.equal(st.state, "working");
    assert.equal(st.wait.reason, "paused");
    v.end();
  });
});

test("a person's Original runs at the viewers' CPU priority, a repackaging made ahead of time at the lowest — the idle class starved it behind a stream encoded on every core", async () => {
  await harness(async ({ spawned }) => {
    const set = new Map(); // pid -> the last priority given
    C.deps.setPriority = (pid, prio) => { set.set(pid, prio); };
    offline.prepare("h264mkv00001", "original", {}, AHEAD); // made ahead of time
    await tick();
    assert.equal(set.get(spawned[0].pid), cpuwork.PRIORITY.background);
    spawned[0].finish();
    await tick();
    offline.prepare("h264mkv00002", "original", {}); // the person on the phone
    await tick();
    assert.equal(spawned.length, 2);
    assert.equal(set.get(spawned[1].pid), cpuwork.PRIORITY.viewer, "somebody waits on it: not the idle class");
    assert.notEqual(cpuwork.PRIORITY.viewer, cpuwork.PRIORITY.background);
  });
});

test("a repackaging made ahead of time that a person then asks for is raised to their level where a priority can be raised", async () => {
  await harness(async ({ spawned }) => {
    const set = new Map();
    C.deps.setPriority = (pid, prio) => { set.set(pid, prio); };
    offline.prepare("h264mkv00001", "original", {}, AHEAD);
    await tick();
    assert.equal(set.get(spawned[0].pid), cpuwork.PRIORITY.background);
    offline.prepare("h264mkv00001", "original", {}); // the person asks for the very copy
    await tick();
    assert.equal(spawned.length, 1, "the same copy, not a second one");
    const raised = require("../src/lib/prio").canRaise();
    assert.equal(set.get(spawned[0].pid), raised ? cpuwork.PRIORITY.viewer : cpuwork.PRIORITY.background);
  });
});

// Reading an HDR film's colours comes before its encode, and can take minutes.
const hdrFilms = async (mapped, fn) => {
  const tonemap = require("../src/media/tonemap");
  const saved = { mapped: tonemap.mapped, vetoFile: tonemap.vetoFile };
  tonemap.mapped = mapped;
  try {
    await harness(async (h) => {
      const known = metadata.getCached; // (the harness puts its own back)
      metadata.getCached = (p) => { const m = known(p); return m && { ...m, video: { ...m.video, hdr: "dolby-vision" } }; };
      await fn(h, tonemap);
    });
  } finally { Object.assign(tonemap, saved); }
};

test("somebody asks for a copy while one made ahead of time still reads its film's colours: theirs goes first", async () => {
  const reads = [];
  await hdrFilms((file) => new Promise((r) => reads.push({ file: path.basename(file, ".mkv"), done: () => r("colours") })), async ({ made }) => {
    offline.prepare("hevcfilm0001", "1080", {}, AHEAD);
    await tick();
    offline.prepare("hevcfilm0002", "720", {});
    await tick();
    assert.deepEqual(reads.map((x) => x.file), ["hevcfilm0001"]);
    reads[0].done();
    await tick(); await tick();
    assert.deepEqual(reads.map((x) => x.file), ["hevcfilm0001", "hevcfilm0002"]);
    reads[1].done();
    await tick(); await tick();
    assert.deepEqual(made(), ["hevcfilm0002:encode"]);
    assert.equal(offline.status("hevcfilm0001", "1080").state, "queued");
  });
});

test("a film whose colours cannot be mapped is made once more without them, and only once", async () => {
  let vetoed = false;
  await hdrFilms(async () => (vetoed ? null : "zscale=1"), async ({ w, spawned }, tonemap) => {
    tonemap.vetoFile = (file, err) => (!vetoed && /filter/.test(err) ? (vetoed = true) : false);
    offline.prepare("hevcfilm0001", "720", {});
    await tick(); await tick();
    assert.ok(spawned[0].args.includes("zscale=1"));
    spawned[0].stderr.emit("data", "Error reinitializing filters!");
    spawned[0].fail();
    await w.advance(1000); await tick();
    assert.equal(spawned.length, 2);
    assert.ok(!spawned[1].args.includes("zscale=1"));
    spawned[1].fail();
    await w.advance(1000);
    assert.equal(spawned.length, 2);
    assert.equal(offline.status("hevcfilm0001", "720").state, "error");
  });
});
