// Store writes OFF the event loop (src/lib/jsonstore.js FileWriter): a
// write a timer makes goes through the threadpool — temp file of its own,
// fsync, rename, the same crash-safety — one at a time per store, a burst
// coalesced; a synchronous flush (shutdown) overtakes whatever is under way
// and an older write can never be renamed over a newer one.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const js = require("../src/lib/jsonstore");
const { JsonStore } = js;
const I = js._internals;

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "aurora-async-"));
const rm = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} };
const forget = (s) => { if (s.saveTimer) clearTimeout(s.saveTimer); if (s.retryTimer) clearTimeout(s.retryTimer); I.instances.delete(s); };
const files = (dir) => fs.readdirSync(dir).sort();
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));

// open() made slow (a disk under pressure): the handle's calls are counted
const slowDisk = (ms, calls) => {
  const real = { ...I.aio };
  I.aio.open = async (p, flags) => {
    await new Promise((r) => setTimeout(r, ms));
    const fh = await real.open(p, flags);
    const sync = fh.sync.bind(fh);
    fh.sync = async () => { calls.push("fsync"); return sync(); };
    return fh;
  };
  return () => Object.assign(I.aio, real);
};

test("a timer's write leaves the loop free while the disk is slow, and is durable (fsync) when it lands", async () => {
  const dir = tmp();
  const calls = [];
  const restore = slowDisk(400, calls);
  const s = new JsonStore(path.join(dir, "downloads.json"), [], { sqlite: false });
  try {
    s.data.push({ id: 1 });
    const p = s.persist();
    await new Promise((r) => setImmediate(r)); // the loop turns while the write waits for the disk
    assert.equal(s.dirty, true, "unwritten until it has landed");
    assert.equal(await p, true);
    assert.deepEqual(read(s.filePath), [{ id: 1 }]);
    assert.equal(s.dirty, false);
    assert.ok(calls.includes("fsync"), "fsynced before the rename");
    assert.ok(!files(dir).some((n) => n.endsWith(".tmp")), "no temp file left");
  } finally {
    restore();
    forget(s);
    rm(dir);
  }
});

test("one write at a time per store: a burst during a slow write is ONE more write, with the latest data", async () => {
  const dir = tmp();
  const calls = [];
  const restore = slowDisk(150, calls);
  const s = new JsonStore(path.join(dir, "requests.json"), { n: 0 }, { sqlite: false });
  try {
    s.data.n = 1;
    const first = s.persist();
    for (let i = 2; i <= 30; i++) { s.data.n = i; s.persist(); }
    await first;
    await s.idle();
    assert.equal(read(s.filePath).n, 30);
    assert.equal(s.writes, 2, "the first, then one for everything asked meanwhile");
    assert.equal(s.dirty, false);
  } finally {
    restore();
    forget(s);
    rm(dir);
  }
});

test("a change made while a write is under way keeps the store unwritten until it is written too", async () => {
  const dir = tmp();
  const calls = [];
  const restore = slowDisk(150, calls);
  const s = new JsonStore(path.join(dir, "bans.json"), {});
  try {
    s.data.a = 1;
    const p = s.persist();
    await new Promise((r) => setTimeout(r, 20));
    s.data.b = 2;
    s.save();
    await p;
    assert.equal(s.dirty, true, "b is not on disk yet");
    js.flushAll();
    assert.deepEqual(read(s.filePath), { a: 1, b: 2 });
    assert.equal(s.dirty, false);
  } finally {
    restore();
    forget(s);
    rm(dir);
  }
});

test("a synchronous flush (shutdown) overtakes a slow write under way: the newest data stays, the older write is dropped", async () => {
  const dir = tmp();
  const calls = [];
  const restore = slowDisk(250, calls);
  const s = new JsonStore(path.join(dir, "push.json"), { v: 0 });
  try {
    s.data.v = 1;
    const p = s.persist(); // still opening its temp file
    s.data.v = 2;
    assert.equal(s.flush(), true);
    assert.equal(read(s.filePath).v, 2);
    await p;
    await s.idle();
    assert.equal(read(s.filePath).v, 2, "the older write never landed over it");
    assert.ok(!files(dir).some((n) => n.endsWith(".tmp")), "its temp file was removed");
  } finally {
    restore();
    forget(s);
    rm(dir);
  }
});

test("flush() while an older write waits for its rename, however long (the threads are busy with slow reads): the older one never lands last", async () => {
  const dir = tmp();
  const real = { ...I.aio };
  let reached;
  const waiting = new Promise((r) => { reached = r; });
  let go;
  const freed = new Promise((r) => { go = r; });
  I.aio.rename = async (a, b) => { if (b.endsWith("push.json")) { reached(); await freed; } return real.rename(a, b); };
  const s = new JsonStore(path.join(dir, "push.json"), { v: 0 });
  try {
    s.data.v = "older";
    const p = s.persist();
    await waiting;
    s.data.v = "newer";
    assert.equal(s.flush(), true); // the server is stopping
    go();
    await p;
    await s.idle();
    assert.equal(read(s.filePath).v, "newer");
    assert.equal(s.dirty, false);
    assert.equal(s.failures, 0, "being overtaken is not a failure");
    assert.ok(!files(dir).some((n) => n.endsWith(".tmp")));
  } finally {
    Object.assign(I.aio, real);
    forget(s);
    rm(dir);
  }
});

test("a timer-driven write that fails is not forgotten: unsaved, tried again later, and lands", async (t) => {
  const dir = tmp();
  const real = { ...I.aio };
  let fail = 1;
  I.aio.open = (p, f) => (fail-- > 0 ? Promise.reject(Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" })) : real.open(p, f));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const s = new JsonStore(path.join(dir, "reports.json"), { reports: [] }, { sqlite: false });
  const saved = console.error;
  console.error = () => {};
  try {
    s.data.reports.push(1);
    s.save();
    t.mock.timers.tick(I.DEBOUNCE_MS);
    await s.idle();
    assert.ok(s.unsavedSince > 0 && s.dirty);
    t.mock.timers.tick(I.RETRY_LATER_MS);
    await s.idle();
    assert.equal(s.dirty, false);
    assert.deepEqual(read(s.filePath), { reports: [1] });
  } finally {
    console.error = saved;
    t.mock.timers.reset();
    Object.assign(I.aio, real);
    forget(s);
    rm(dir);
  }
});

test("a cache is written off the loop without fsync; a last-good copy is taken off the loop too", async () => {
  const dir = tmp();
  const calls = [];
  const restore = slowDisk(1, calls);
  try {
    const c = new JsonStore(path.join(dir, "cache", "similar.json"), {});
    c.data.a = 1;
    await c.persist();
    assert.ok(!calls.includes("fsync"), "a cache is rebuilt, not fsynced");
    forget(c);
    const s = new JsonStore(path.join(dir, "intros.json"), {});
    s.data.a = 1;
    await s.persist();
    await s.idle();
    assert.deepEqual(read(path.join(dir, "intros.json.good1")), { a: 1 }, "a last-good copy, read back and named");
    forget(s);
  } finally {
    restore();
    rm(dir);
  }
});

test("a process killed while writing off the loop flat out never leaves an unreadable store", { timeout: 120000 }, async () => {
  const dir = tmp();
  const file = path.join(dir, "busy.json");
  const writer = path.join(dir, "writer.js");
  fs.writeFileSync(writer, `
    const { JsonStore } = require(${JSON.stringify(path.join(__dirname, "..", "src", "lib", "jsonstore.js"))});
    const s = new JsonStore(${JSON.stringify(file)}, { n: 0, pad: [] });
    for (let i = 0; i < 4000; i++) s.data.pad[i] = "row " + i + " ".repeat(40);
    s.data.n++; s.flush();
    process.stdout.write("ready\\n");
    const go = () => { s.data.n++; s.persist().then(go); };
    go();
  `);
  try {
    let last = 0;
    for (let round = 0; round < 8; round++) {
      const child = spawn(process.execPath, [writer], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
      await new Promise((resolve) => child.stdout.once("data", resolve));
      await new Promise((r) => setTimeout(r, 40 + round * 23));
      child.kill("SIGKILL");
      await new Promise((resolve) => child.once("exit", resolve));
      const d = JSON.parse(fs.readFileSync(file, "utf8"));
      assert.equal(d.pad.length, 4000);
      assert.ok(d.n >= last);
      last = d.n;
    }
  } finally {
    rm(dir);
  }
});

// ------------------------------------------------ a large store, in slices

// a household large enough to be made into text in slices (some 4 MB: 700 KB were two slices on a fast PC at rest)
const crowd = (people = 40, rows = 1200) => {
  const d = { profiles: [], state: {}, pending: [], access: {} };
  for (let i = 0; i < people; i++) {
    d.profiles.push({ id: `p${i}`, name: `אורח ${i} 🍿` });
    const s = (d.state[`p${i}`] = { progress: {}, watchlist: [] });
    for (let k = 0; k < rows; k++) s.progress[`film-${i}-${k}`] = { position: k, duration: 7200, finished: false, updatedAt: 1700000000000 + k };
  }
  return d;
};
// the store, and every whole text that is written (off the loop) from here on
const crowdStore = async (dir, opts = {}) => {
  const file = path.join(dir, "crowd.json");
  fs.writeFileSync(file, JSON.stringify(crowd()));
  const s = new JsonStore(file, () => ({ profiles: [], state: {} }), opts);
  await s.idle(); // (its last-good copy, of the start)
  const written = [];
  const write = s._writer.write.bind(s._writer);
  s._writer.write = (t) => { written.push(Array.isArray(t) ? Buffer.concat(t).toString() : t); return write(t); };
  return { s, file, written };
};

// a few people to a slice, however fast the machine is
const slowly = async (fn) => {
  const real = performance.now;
  let t = 0;
  performance.now = () => ++t;
  try { return await fn(); } finally { performance.now = real; }
};

test("a large store is made into text a few ms at a time, and the file holds exactly JSON.stringify of it", async () => {
  const dir = tmp();
  const heard = [];
  const { s, file, written } = await crowdStore(dir, { prepare: () => 7, afterWrite: (...a) => heard.push(a) });
  try {
    let turns = 0;
    let on = true;
    const spin = () => { if (!written.length) turns++; if (on) setImmediate(spin); };
    setImmediate(spin);
    s.data.state.p3.watchlist.push("tt1");
    s.lastGoodAt = 0;
    assert.equal(await slowly(() => s.persist()), true);
    await s.idle();
    on = false;
    assert.ok(turns >= 3, `the loop turned ${turns} times before the text was whole`);
    const text = fs.readFileSync(file, "utf8");
    assert.equal(text, JSON.stringify(s.data));
    assert.deepEqual(heard, [[null, 7, js.md5(text)]], "what prepare returned, and the md5 of what the disk holds");
    assert.equal(fs.readFileSync(`${file}.good1`, "utf8"), text, "a last-good copy of the same");
    assert.equal(s.dirty, false);
    assert.equal(await s.persist(), true);
    assert.equal(s.writes, 1, "nothing changed: nothing written");
  } finally { forget(s); rm(dir); }
});

test("the text in parts is JSON.stringify's, whatever is in the store", () => {
  const odd = [
    {}, [], { a: {}, b: [] }, [[], {}, null, undefined, 1], { a: undefined, b: () => 1, c: { d: undefined, e: null }, f: [undefined, () => 1] },
    { at: new Date(0), "שם \"x\"\n": "\ud800 lone", n: NaN, z: -0, deep: { deeper: { deepest: [1, { a: 2 }] } } },
    { list: [{ a: 1 }, [2], "3"], t: { toJSON: () => "mine" }, gone: { toJSON: () => undefined } }, { 2: "b", 1: "a", x: Object.create(null) },
    Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}`, { i, u: undefined }])), Array.from({ length: 50 }, (_, i) => (i % 7 ? { i } : undefined)),
  ];
  for (const d of odd) assert.equal([...I.partsOf(d)].join(""), JSON.stringify(d));
});

test("a change while the text is being made begins it again: nobody's half of a change is ever written", () => slowly(async () => {
  const dir = tmp();
  const { s, written } = await crowdStore(dir);
  try {
    s.data.state.p0.watchlist.push("tt1");
    const p = s.persist();
    await new Promise((r) => setImmediate(() => setImmediate(r))); // the first people are in the text by now
    // one row goes from the last person to the first: written in between, it would be nowhere
    const row = s.data.state.p39.progress["film-39-7"];
    delete s.data.state.p39.progress["film-39-7"];
    s.data.state.p0.progress["film-39-7"] = row;
    s.save();
    await p;
    await s.idle();
    assert.ok(written.length >= 1);
    for (const t of written) assert.equal(t.split('"film-39-7"').length, 2, "the row is there, once");
    assert.equal(s.dirty, false, "the change went with it");
  } finally { forget(s); rm(dir); }
}));

test("flush() while the text is being made: what it wrote is not written over by older slices", () => slowly(async () => {
  const dir = tmp();
  let gen = 0;
  const heard = [];
  const { s, file } = await crowdStore(dir, { prepare: () => gen, afterWrite: (t, upTo) => heard.push(upTo) });
  try {
    s.data.state.p39.watchlist.push("tt1");
    const p = s.persist();
    await new Promise((r) => setImmediate(() => setImmediate(r)));
    s.data.state.p0.progress["film-0-1"].position = 999; // a playback tick: no save(), the journal has it as number 1
    gen = 1;
    assert.equal(s.flush(), true); // (a backup begins) the journal's row 1 is let go
    await p;
    await s.idle();
    assert.equal(read(file).state.p0.progress["film-0-1"].position, 999);
    assert.equal(heard.at(-1), 1);
  } finally { forget(s); rm(dir); }
}));

test("a large store changed all the time is written all the same", async () => {
  const dir = tmp();
  const { s, file } = await crowdStore(dir);
  let on = true;
  const busy = () => { if (!on) return; s.data.n = (s.data.n || 0) + 1; s.rev++; s.dirty = true; setImmediate(busy); };
  try {
    busy();
    assert.equal(await s.persist(), true);
    assert.ok(read(file).n > 0);
  } finally { on = false; await s.idle(); forget(s); rm(dir); }
});

test("on a server so busy that it gives few slices, the text is whole after a few seconds all the same", async () => {
  const dir = tmp();
  const { s, written } = await crowdStore(dir);
  const real = performance.now;
  let ahead = 0;
  performance.now = () => ++ahead; // (a clock of its own: the same on a fast machine)
  let turns = 0;
  let on = true;
  const busy = () => { if (!on) return; turns++; ahead += 1000; setImmediate(busy); }; // (every turn of the loop takes a second)
  try {
    s.data.state.p0.watchlist.push("tt1");
    const p = s.persist();
    setImmediate(busy);
    while (!written.length) await new Promise((r) => setImmediate(r));
    assert.ok(turns >= 2 && turns < 12, `${turns} seconds`);
    on = false;
    assert.equal(await p, true);
    assert.equal(written[0], JSON.stringify(s.data));
  } finally { on = false; performance.now = real; await s.idle(); forget(s); rm(dir); }
});

test("AURORA_STORE_SLICES=0: in one go, as before; the file is the same", async () => {
  const dir = tmp();
  const { s, file, written } = await crowdStore(dir);
  process.env.AURORA_STORE_SLICES = "0";
  try {
    s.data.state.p0.watchlist.push("tt1");
    const p = s.persist();
    assert.equal(written.length, 1, "whole at once");
    await p;
    assert.equal(fs.readFileSync(file, "utf8"), JSON.stringify(s.data));
    delete process.env.AURORA_STORE_SLICES;
    await s.persist();
    assert.equal(s.writes, 1, "the same bytes and the same digest: nothing to write");
  } finally { delete process.env.AURORA_STORE_SLICES; await s.idle(); forget(s); rm(dir); }
});

test("a disk that fills up half-way through a large store: the old file stays whole, nothing is left lying there, and it is written once there is room", async (t) => {
  const dir = tmp();
  const { s, file } = await crowdStore(dir);
  const before = fs.readFileSync(file, "utf8");
  const real = { ...I.aio };
  const sync = I.io.writeSync;
  const full = () => Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
  I.aio.open = async (...a) => {
    const fh = await real.open(...a);
    const write = fh.writeFile.bind(fh);
    let n = 0;
    fh.writeFile = async (b) => { if (++n > 1) { await write(b.subarray(0, 1000)); throw full(); } return write(b); };
    return fh;
  };
  I.io.writeSync = (fd, b, from = 0) => { if (from > 0) throw full(); return sync(fd, b.subarray(0, 100000), from); };
  const said = console.error;
  console.error = () => {};
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    s.lastGoodAt = 1; // (one is due: not of what is not on the disk)
    s.data.state.p39.watchlist.push("tt1");
    s.save();
    t.mock.timers.tick(I.DEBOUNCE_MS);
    await s.idle();
    assert.equal(s.flush(), false, "a shutdown meets the same");
    assert.ok(s.dirty && s.unsavedSince, "it is known to be unsaved");
    assert.equal(fs.readFileSync(file, "utf8"), before);
    assert.equal(fs.readFileSync(`${file}.good1`, "utf8"), before);
    assert.deepEqual(files(dir), ["crowd.json", "crowd.json.good1"], "no half of a file takes the room that is left");
    Object.assign(I.aio, real);
    I.io.writeSync = sync;
    t.mock.timers.tick(I.RETRY_LATER_MS);
    await s.idle();
    assert.equal(fs.readFileSync(file, "utf8"), JSON.stringify(s.data));
    assert.equal(s.dirty, false);
  } finally {
    t.mock.timers.reset();
    console.error = said;
    Object.assign(I.aio, real);
    I.io.writeSync = sync;
    forget(s);
    rm(dir);
  }
});

test("a disk that stays full: a large store is tried less and less often, a small one as before; a press is tried at once", async (t) => {
  const dir = tmp();
  const { s } = await crowdStore(dir);
  const small = new JsonStore(path.join(dir, "small.json"), {});
  const real = { ...I.aio };
  const tries = { crowd: 0, small: 0 };
  I.aio.open = async (f, ...a) => {
    if (/\.good1/.test(f)) return real.open(f, ...a);
    tries[/crowd/.test(f) ? "crowd" : "small"]++;
    throw Object.assign(new Error("ENOSPC: no space left on device, open"), { code: "ENOSPC" });
  };
  const said = console.error;
  console.error = () => {};
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const minutes = async (n) => { for (let i = 0; i < n * 30; i++) { t.mock.timers.tick(2000); await s.idle(); await small.idle(); } };
  try {
    s.data.state.p1.watchlist.push("tt1");
    s.save();
    small.data.a = 1;
    small.save();
    await minutes(5);
    assert.ok(tries.small >= 140, `the small one ${tries.small} times`);
    assert.ok(tries.crowd >= 6 && tries.crowd <= 12, `the large one ${tries.crowd} times in five minutes`);
    const before = tries.crowd;
    s.data.state.p1.watchlist.push("tt2");
    s.save();
    t.mock.timers.tick(I.DEBOUNCE_MS);
    await s.idle();
    assert.equal(tries.crowd, before + 1);
    Object.assign(I.aio, real);
    await minutes(1);
    assert.deepEqual(read(s.filePath).state.p1.watchlist, ["tt1", "tt2"], "within a minute of there being room");
    assert.equal(s.dirty, false);
    assert.equal(small.dirty, false);
  } finally {
    t.mock.timers.reset();
    console.error = said;
    Object.assign(I.aio, real);
    forget(s);
    forget(small);
    rm(dir);
  }
});

test("a large store another program holds (a virus scanner): written two seconds after it is let go, not up to a minute", async (t) => {
  const dir = tmp();
  const { s } = await crowdStore(dir);
  const real = { ...I.aio };
  const why = { code: "EBUSY" };
  I.aio.open = async (f, ...a) => {
    if (why.code && !/\.good1/.test(f)) throw Object.assign(new Error(why.code), { code: why.code });
    return real.open(f, ...a);
  };
  const said = console.error;
  console.error = () => {};
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const wait = async (ms) => { t.mock.timers.tick(ms); await s.idle(); };
  try {
    s.data.state.p1.watchlist.push("tt1");
    s.save();
    for (let i = 0; i < 40; i++) await wait(2000);
    assert.equal(s.dirty, true);
    why.code = null;
    await wait(I.RETRY_LATER_MS);
    assert.deepEqual(read(s.filePath).state.p1.watchlist, ["tt1"]);
    assert.equal(s.dirty, false);
  } finally {
    t.mock.timers.reset();
    console.error = said;
    Object.assign(I.aio, real);
    forget(s);
    rm(dir);
  }
});

test("a command run once with sudo (a restore, a start by hand) leaves the files to the user who had them, both ways of writing", async () => {
  const dir = tmp();
  const { s, file } = await crowdStore(dir);
  const { uid, gid } = fs.statSync(file);
  const real = { getuid: process.getuid, fchownSync: fs.fchownSync, open: I.aio.open };
  const given = [];
  fs.fchownSync = (fd, ...who) => { given.push(["sync", ...who]); };
  I.aio.open = async (f, ...a) => { const fh = await real.open(f, ...a); fh.chown = async (...who) => { given.push([/\.good1/.test(f) ? "good" : "async", ...who]); }; return fh; };
  try {
    process.getuid = () => 0;
    s.lastGoodAt = 0;
    s.data.state.p1.watchlist.push("tt1");
    await s.persist();
    await s.idle();
    js.atomicWriteSync(file, JSON.stringify(s.data));
    assert.deepEqual(given, [["async", uid, gid], ["good", uid, gid], ["sync", uid, gid]]);
    // anybody else may not give files away, and does not try
    given.length = 0;
    process.getuid = () => 1000;
    js.atomicWriteSync(file, JSON.stringify(s.data));
    assert.deepEqual(given, []);
  } finally {
    if (real.getuid) process.getuid = real.getuid; else delete process.getuid;
    fs.fchownSync = real.fchownSync;
    I.aio.open = real.open;
    forget(s);
    rm(dir);
  }
});

// ------------------------------------------------ a flush meets a write under way

test("a flush while an older write is being given its name: the store knows which of the two the disk holds", async () => {
  const dir = tmp();
  const real = { ...I.aio };
  let named;
  const renamed = new Promise((r) => { named = r; });
  let go;
  I.aio.rename = async (a, b) => { await real.rename(a, b); if (!b.endsWith("bans.json")) return; named(); await new Promise((r) => { go = r; }); };
  const heard = [];
  const s = new JsonStore(path.join(dir, "bans.json"), {}, { afterWrite: (t) => heard.push(t) });
  try {
    s.data.on = true;
    const p = s.persist();
    await renamed; // the disk has it, the loop has not heard yet
    s.data.on = false;
    assert.equal(s.flush(), true);
    go();
    await p;
    assert.equal(heard.at(-1), '{"on":false}', "the last word is what the disk holds (the watch journal is based on it)");
    s.data.on = true;
    s.flush();
    assert.deepEqual(read(s.filePath), { on: true }, "switched on again: written, not taken for what is there already");
  } finally {
    Object.assign(I.aio, real);
    forget(s);
    rm(dir);
  }
});

test("switched on and off again while the first is being written: a flush does not leave it on", async () => {
  const dir = tmp();
  const s = new JsonStore(path.join(dir, "bans.json"), {});
  s.data.on = false;
  s.flush();
  const restore = slowDisk(150, []);
  try {
    s.data.on = true;
    const p = s.persist();
    s.data.on = false;
    s.save();
    assert.equal(s.flush(), true);
    await p;
    await s.idle();
    js.flushAll();
    assert.deepEqual(read(s.filePath), { on: false });
  } finally {
    restore();
    forget(s);
    rm(dir);
  }
});

test("what is due is not put off by a later save that may wait", async (t) => {
  const dir = tmp();
  const real = { ...I.aio };
  const gates = [];
  I.aio.open = async (...a) => { await new Promise((r) => gates.push(r)); return real.open(...a); };
  const s = new JsonStore(path.join(dir, "cache", "watch.json"), {});
  const gate = async () => { const until = Date.now() + 5000; while (!gates.length && Date.now() < until) await new Promise((r) => setImmediate(r)); return gates.shift(); };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    s.data.film = "started";
    s.persist();
    const first = await gate(); // on a slow disk
    s.data.film = "stopped at 1:02:03";
    s.save(); // matters: within 1.5 s
    t.mock.timers.tick(I.DEBOUNCE_MS); // its time has come, the first is still being written
    s.data.tick = 1;
    s.save({ within: 3600 * 1000 }); // may wait
    first();
    const second = await gate();
    assert.ok(second, "the write that was due follows at once");
    second();
    await s.idle();
    assert.deepEqual(read(s.filePath), { film: "stopped at 1:02:03", tick: 1 });
  } finally {
    t.mock.timers.reset();
    Object.assign(I.aio, real);
    forget(s);
    rm(dir);
  }
});

test("a store closed to the other users of the machine (chmod 600) stays closed after a save, its last-good copies too", async () => {
  const dir = tmp();
  const file = path.join(dir, "profiles.json");
  const win = process.platform === "win32"; // (it has no such modes: what would be asked of the system is looked at)
  const house = (name) => ({ profiles: [{ id: "a", name }], state: {} });
  fs.writeFileSync(file, JSON.stringify(house("Ann")));
  if (!win) fs.chmodSync(file, 0o600);
  const real = { statSync: fs.statSync, stat: fs.promises.stat, openSync: fs.openSync, open: I.aio.open };
  const asked = {};
  const note = (p, flags, mode) => { if (flags === "w") (asked[path.basename(p).replace(/\.json\..*/, ".json")] ||= []).push(mode); };
  const closed = (p, st) => { if (win && String(p).startsWith(file)) st.mode = 0o100600; return st; };
  fs.statSync = (p, ...a) => closed(p, real.statSync(p, ...a));
  fs.promises.stat = async (p, ...a) => closed(p, await real.stat(p, ...a));
  fs.openSync = (p, flags, mode) => { note(p, flags, mode); return real.openSync(p, flags, mode); };
  I.aio.open = (p, flags, mode) => { note(p, flags, mode); return real.open(p, flags, mode); };
  let s;
  try {
    s = new JsonStore(file, () => house("Watcher")); // (a last-good copy, at once)
    s.data.profiles[0].name = "Ann B.";
    s.flush();
    s.lastGoodAt = 1; // (another one is due)
    s.data.profiles[0].name = "Ann C.";
    await s.persist();
    await s.idle();
    assert.equal(asked["profiles.json"].length, 4, "two saves, two last-good copies");
    assert.ok(asked["profiles.json"].every((m) => m === 0o600), String(asked["profiles.json"]));
    if (!win) for (const n of ["", ".good1", ".good2"]) assert.equal(fs.statSync(file + n).mode & 0o777, 0o600, n);
  } finally {
    Object.assign(fs, { statSync: real.statSync, openSync: real.openSync });
    fs.promises.stat = real.stat;
    I.aio.open = real.open;
    if (s) forget(s);
    rm(dir);
  }
});
