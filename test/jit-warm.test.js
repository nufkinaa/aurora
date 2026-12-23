// jit, before and after the viewer: a start that is made ahead of the click
// (warmSegment), a title's producers stopping when its viewer leaves
// (release), and an encoder nobody reads any more no longer holding a slot
// against the next title (the census's `left`).
//  • the bounds are pure — fixture jobs with fake producers;
//  • the real thing, when ffmpeg is on the machine: a warm-up makes the
//    first segments and stops by itself; a viewer arriving turns it into an
//    ordinary producer.
//      node --test test/jit-warm.test.js
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const jit = require("../src/media/jit");
const media = require("./support/media");
const J = jit._internals;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-jitwarm-"));
const table = Array.from({ length: 900 }, (_, i) => ({ start: i * 6, dur: 6 }));
let made = 0;
const dirs = [];
const mkJob = ({ enc = false, title = `W${made}` } = {}) => {
  const d = path.join(tmp, `job${made++}`);
  dirs.push(d);
  const job = jit.jobFor(d, { key: title, table }, { enc });
  job.dir = d;
  return job;
};
const producer = (job, fromSeg, nextSeg = fromSeg) => {
  const run = { fromSeg, nextSeg, proc: { kill() { run.killed = true; } } };
  job.producers.push(run);
  return run;
};
const forget = () => {
  for (const d of dirs.splice(0)) { const j = J.jobs.get(d); if (j) j.producers.length = 0; J.dropJob(d); }
  J.warmStarts.length = 0;
  J.warmRests.length = 0;
};
test.after(() => { forget(); fs.rmSync(tmp, { recursive: true, force: true }); });

const fakeInput = { url: "nothing.mkv", extra: [], fmt: null };

// ---------- an encoder nobody reads no longer blocks the next title ----------
test("census: another title's encoder counts while someone reads it, and stops counting once nobody has asked for 20 s", () => {
  forget();
  J.setOutsideEncodes(() => 0);
  try {
    const ep1 = mkJob({ enc: true, title: "episode 1" });
    producer(ep1, 3, 9);
    const now = Date.now();
    // its viewer is there (the job was just asked for something)
    let c = J.encodeCensus("episode 2", null, now);
    assert.equal(c.others, 1);
    assert.equal(c.left.length, 0);
    assert.equal(jit.encodeRoom("episode 2", false), false, "a lighter rendition never takes the last slot");
    // …and 21 s later, with nobody waiting: left behind
    assert.equal(J.ABANDONED_MS, 20000);
    c = J.encodeCensus("episode 2", null, now + 21000);
    assert.equal(c.others, 0);
    assert.equal(c.left.length, 1);
    // a request still waiting on it is a viewer, however long ago it was made
    ep1.waiting = 1;
    assert.equal(J.encodeCensus("episode 2", null, now + 60000).others, 1);
    ep1.waiting = 0;
  } finally {
    forget();
  }
});

test("admission: the abandoned encoder is parked when the next title wants the slot, and only then", () => {
  forget();
  J.setOutsideEncodes(() => 0);
  try {
    const ep1 = mkJob({ enc: true, title: "episode 1" });
    const run = producer(ep1, 3, 9);
    const ep2 = mkJob({ enc: true, title: "episode 2" });
    // still being read: the lighter rendition of episode 2 is refused
    assert.equal(J.admitEncode(ep2, false), false);
    assert.equal(run.killed, undefined, "a refusal parks nothing");
    // nobody has asked episode 1 for anything in 21 s
    ep1.lastAccess = Date.now() - 21000;
    assert.equal(jit.encodeRoom("episode 2", false), true, "the master may offer the lighter renditions again");
    assert.equal(run.killed, undefined, "asking parks nothing");
    assert.equal(J.admitEncode(ep2, false), true);
    assert.equal(run.killed, true, "episode 1's encoder was parked for it");
    assert.equal(ep1.producers.length, 0);
    assert.equal(jit.encodeCount(), 0);
  } finally {
    forget();
  }
});

test("a hint that makes nothing leaves what was kept of the film as it is, and says nothing of how it was made", async () => {
  forget();
  J.setOutsideEncodes(() => 0);
  try {
    // yesterday's pieces, tone-mapped; the hint comes while another film is encoded, and would do without
    const input = (vf) => ({ ...fakeInput, enc: { name: "h264", essential: true, videoArgs: ["-vf", vf], audioRate: "192k" } });
    const dir = path.join(tmp, `job${made}`);
    fs.mkdirSync(dir);
    fs.writeFileSync(jit.segPath(dir, 0, null), "toned");
    fs.writeFileSync(path.join(dir, J.MADE), JSON.stringify({ algo: 2, sig: J.sigOf(input("tonemap")), at: Date.now() }));
    const job = mkJob({ enc: true, title: "film H" });
    producer(mkJob({ enc: true, title: "film O" }), 0, 2);
    assert.equal(jit.warmSegment(dir, job, input("scale"), 0), "refused");
    assert.equal(await jit.ensureSegment(dir, job, input("tonemap"), 0), jit.segPath(dir, 0, null));
    assert.equal(fs.readFileSync(jit.segPath(dir, 0, null), "utf8"), "toned");
    assert.equal(J.readMade(dir).sig, J.sigOf(input("tonemap")), "the next evening goes by how the viewer's own were made");
  } finally {
    forget();
  }
});

test("admission: encodes outside jit are never 'abandoned' — they still count", () => {
  forget();
  J.setOutsideEncodes(() => 1);
  try {
    const ep2 = mkJob({ enc: true, title: "episode 2" });
    assert.equal(J.admitEncode(ep2, false), false);
    assert.equal(J.admitEncode(ep2, true), true, "the essential rendition takes the last slot, as before");
  } finally {
    forget();
    J.setOutsideEncodes(() => 0);
  }
});

// ---------- the viewer left ----------
test("release: every producer of that title nobody is waiting on stops; other titles and waited-on producers do not", () => {
  forget();
  const copy = mkJob({ title: "film A" });
  const enc = mkJob({ enc: true, title: "film A" });
  const busy = mkJob({ enc: true, title: "film A" });
  const other = mkJob({ enc: true, title: "film B" });
  const a = producer(copy, 0, 40);
  const b = producer(enc, 10, 14);
  const c = producer(busy, 20, 20);
  const d = producer(other, 0, 2);
  busy.waiting = 1; // a request is waiting on this one right now
  assert.equal(jit.release("film A"), 2);
  assert.equal(a.killed, true);
  assert.equal(b.killed, true);
  assert.equal(c.killed, undefined, "somebody is waiting on it");
  assert.equal(d.killed, undefined, "another title");
  assert.equal(jit.release("film A"), 0, "nothing left to stop");
  assert.equal(jit.release("no such title"), 0);
  busy.waiting = 0;
  forget();
});

test("a goodbye that comes before its own dropped request is noticed stops the film a moment later, unless somebody asked again", async () => {
  forget();
  const left = mkJob({ title: "film L" });
  const back = mkJob({ title: "film M" });
  const a = producer(left, 0, 17);
  const b = producer(back, 0, 17);
  for (const [job, title] of [[left, "film L"], [back, "film M"]]) {
    jit.noteViewer(job, "s:alice");
    job.waiting = 1; // the segment that is being dropped at this very moment
    assert.equal(jit.release(title, "s:alice"), 0);
    job.waiting = 0;
  }
  jit.jobFor(back.dir, { key: "film M", table }, { enc: false }); // opened again at once
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(a.killed, true, "nobody is in it");
  assert.equal(left.producers.length, 0);
  assert.equal(b.killed, undefined, "somebody came back");
  forget();
});

// Whose goodbye it is (the route says who asked for each segment and who is
// leaving): only somebody who was reading the title can stop anything, and
// never what another viewer is still reading.
test("release by a viewer: a stranger's goodbye stops nothing; a viewer's own does; a film someone else is in is left alone", () => {
  forget();
  const now = Date.now();
  // one film, one viewer
  const solo = mkJob({ enc: true, title: "film S" });
  const s = producer(solo, 0, 4);
  jit.noteViewer(solo, "s:alice", now);
  assert.equal(jit.release("film S", "s:mallory", now), 0, "somebody who never read it");
  assert.equal(jit.release("film S", null, now), 0, "nobody at all (no session, no device)");
  assert.equal(jit.release("film S", "", now), 0);
  assert.equal(s.killed, undefined);
  assert.equal(jit.release("another film", "s:alice", now), 0, "her goodbye for a film she is not in");
  assert.equal(s.killed, undefined);
  assert.equal(jit.release("film S", "s:alice", now), 1, "her own");
  assert.equal(s.killed, true);
  // one film, two viewers on the same rendition, and a second rendition only one of them used
  const shared = mkJob({ title: "film T" });
  const mine = mkJob({ enc: true, title: "film T" });
  const a = producer(shared, 0, 30);
  const b = producer(mine, 0, 3);
  jit.noteViewer(shared, "s:alice", now);
  jit.noteViewer(shared, "s:bob", now);
  jit.noteViewer(mine, "s:alice", now);
  assert.equal(jit.release("film T", "s:alice", now + 1000), 1, "only the rendition nobody else is reading");
  assert.equal(a.killed, undefined, "bob is still in the film");
  assert.equal(b.killed, true);
  assert.equal(jit.release("film T", "s:alice", now + 2000), 0, "she has left: a second goodbye is nobody's");
  // bob went quiet long ago (paused, or gone without a word) — his goodbye still counts as his
  assert.equal(jit.release("film T", "s:bob", now + 60000), 1);
  assert.equal(a.killed, true);
  // a viewer who read it and another who stopped asking 20 s ago: the first one's goodbye frees it
  const old = mkJob({ enc: true, title: "film U" });
  const u = producer(old, 0, 2);
  jit.noteViewer(old, "s:bob", now - J.ABANDONED_MS - 1000);
  jit.noteViewer(old, "s:alice", now);
  assert.equal(jit.release("film U", "s:alice", now), 1);
  assert.equal(u.killed, true);
  forget();
});

test("release by a viewer: what was made for their own spot ends with them, the other one's goes on, and the next film has its encoder", () => {
  forget();
  J.setOutsideEncodes(() => 0);
  try {
    const now = Date.now();
    const job = mkJob({ enc: true, title: "film V" });
    const hers = producer(job, 0, 6);
    const his = producer(job, 300, 304);
    for (const [who, k, at] of [["s:alice", 4, now - 5000], ["s:bob", 302, now - 3000]]) { jit.noteViewer(job, who, at); J.noteReader(job, k, at, who); }
    assert.equal(jit.encodeRoom("another film", true), false, "two encoders are all there are");
    assert.equal(jit.release("film V", "s:alice", now), 1);
    assert.equal(hers.killed, true);
    assert.equal(his.killed, undefined, "bob watches on");
    assert.equal(jit.encodeRoom("another film", true), true);
    // side by side with him: nothing to stop
    jit.noteViewer(job, "s:alice", now);
    J.noteReader(job, 303, now, "s:alice");
    assert.equal(jit.release("film V", "s:alice", now + 1000), 0);
    assert.equal(his.killed, undefined);
  } finally {
    forget();
  }
});

// ---------- a client that hung up ----------
test("a request whose client hung up stops waiting — and stops holding its producer", async () => {
  forget();
  J.setOutsideEncodes(() => 0);
  try {
    const job = mkJob({ enc: true, title: "film" });
    const run = producer(job, 0, 0); // an encoder about to make segment 0 (it never will: it is a fixture)
    const input = { ...fakeInput, enc: { videoArgs: [], audioRate: "96k" } };
    let hungUp = false;
    const waiting = jit.ensureSegment(job.dir, job, input, 0, { gone: () => hungUp });
    assert.ok(await until(() => job.waiting === 1), "somebody waits");
    assert.deepEqual(job.wanted, [0]);
    // while it waits, the producer is somebody's: the title cannot be released, the next title is refused
    assert.equal(jit.release("film"), 0);
    assert.equal(jit.encodeRoom("the next episode", false), false);
    // the player seeks away / changes level / closes: the connection drops
    hungUp = true;
    const t0 = Date.now();
    assert.equal(await waiting, null);
    assert.ok(Date.now() - t0 < 1000, "the wait ended at once, not at the 90 s deadline");
    assert.equal(job.waiting, 0);
    assert.deepEqual(job.wanted, []);
    assert.equal(run.killed, undefined, "hanging up stops the wait, not the producer");
    // …and now the viewer's leaving frees the encoder
    assert.equal(jit.release("film"), 1);
    assert.equal(run.killed, true);
    assert.equal(jit.encodeRoom("the next episode", false), true);
  } finally {
    forget();
  }
});

test("a request with nobody hanging up waits as it always did", async () => {
  forget();
  const job = mkJob();
  producer(job, 0, 0);
  let settled = false;
  const p = jit.ensureSegment(job.dir, job, fakeInput, 0, { gone: () => false }).then((f) => { settled = true; return f; });
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(settled, false);
  assert.equal(job.waiting, 1);
  // the segment appears (as a producer's publish would put it there)
  fs.writeFileSync(jit.segPath(job.dir, 0, null), "x");
  assert.equal(await p, jit.segPath(job.dir, 0, null));
  assert.equal(job.waiting, 0);
  forget();
});

// ---------- warm-up: the bounds ----------

test("warm-up never takes or re-aims a job's producer, and adds one only to a copy of a file that is here", () => {
  forget();
  const job = mkJob();
  const run = producer(job, 100, 104);
  // about to be made by the producer that is there
  assert.equal(jit.warmSegment(job.dir, job, fakeInput, 105), "coming");
  // far from it, in a film that is still being fetched
  assert.equal(jit.warmSegment(job.dir, job, { ...fakeInput, url: "http://127.0.0.1:1/x" }, 0), "busy");
  // …or that is encoded
  const enc = mkJob({ enc: true });
  producer(enc, 100, 104);
  assert.equal(jit.warmSegment(enc.dir, enc, fakeInput, 0), "busy");
  assert.equal(run.killed, undefined);
  assert.equal(job.producers.length, 1);
  assert.equal(job.readers.length, 0, "a hint is nobody's reader");
  assert.equal(job.wanted.length, 0);
  forget();
});

test("warm-up answers 'ready' for a segment on disk and 'no' outside the film or for a broken job", () => {
  forget();
  const job = mkJob();
  fs.writeFileSync(jit.segPath(job.dir, 7, null), "x");
  assert.equal(jit.warmSegment(job.dir, job, fakeInput, 7), "ready");
  assert.equal(jit.warmSegment(job.dir, job, fakeInput, -1), "no");
  assert.equal(jit.warmSegment(job.dir, job, fakeInput, table.length), "no");
  job.broken = "the index lied";
  assert.equal(jit.warmSegment(job.dir, job, fakeInput, 3), "no");
  assert.equal(job.producers.length, 0);
  forget();
});

test("warm-up of an ENCODED rendition is refused where it does not fit beside the encoders that run, and while somebody waits for a piece", () => {
  forget();
  let outside = 2; // (the budget of a server that has not measured itself: two)
  J.setOutsideEncodes(() => outside);
  try {
    const job = mkJob({ enc: true, title: "film" });
    const input = { ...fakeInput, enc: { videoArgs: [], audioRate: "96k" } };
    assert.equal(jit.warmSegment(job.dir, job, input, 0), "refused", "two encodes outside jit");
    outside = 1;
    const watched = mkJob({ enc: true, title: "someone else's film" });
    producer(watched, 0, 3);
    assert.equal(jit.warmSegment(job.dir, job, input, 0), "refused", "one there and another title's here");
    outside = 0;
    watched.waiting = 1;
    assert.equal(jit.warmSegment(job.dir, job, input, 0), "refused", "room, but that title's viewer is waiting for a piece");
    watched.waiting = 0;
    assert.equal(job.producers.length, 0);
    assert.equal(J.warmStarts.length, 0, "a refusal is not charged to the minute's budget");
  } finally {
    forget();
    J.setOutsideEncodes(() => 0);
  }
});

test("warm-up is rationed: no more than a handful of starts a minute across the server", () => {
  forget();
  const now = Date.now();
  for (let i = 0; i < J.WARM_MAX_PER_MIN; i++) J.warmStarts.push(now - 1000);
  const job = mkJob();
  assert.equal(jit.warmSegment(job.dir, job, fakeInput, 0, now), "throttled");
  assert.equal(job.producers.length, 0);
  // the pointer moving over a film's line has a budget of its own: it cannot use up the starts'
  J.warmStarts.length = 0;
  J.warmRests.push(...Array(J.WARM_MAX_PER_MIN).fill(now - 1000));
  assert.equal(jit.warmSegment(job.dir, job, fakeInput, 0, now, true), "throttled");
  assert.equal(J.warmStarts.length, 0);
  // a minute on, the budget is back (nothing is started here: the job is made unable to)
  job.broken = "stop";
  assert.equal(jit.warmSegment(job.dir, job, fakeInput, 0, now + 61000), "no");
  forget();
});

// ---------- the real thing ----------
const until = async (fn, ms = 20000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
};

const segs = (d) => fs.readdirSync(d).filter((f) => /^seg\d{5}\.ts$/.test(f)).sort();

test("real ffmpeg: a warm-up makes the start and stops by itself; the viewer's request is then a file read", { skip: media.skip }, async () => {
  forget();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-jitwarm-real-"));
  J.setDeclinedFile(path.join(dir, "declined.json"));
  const d = path.join(dir, "warm");
  try {
    const file = media.steady();
    const buf = fs.readFileSync(file);
    const entry = await jit.tableFor(`warm-${Date.now()}`, media.rangeOf(buf), buf.length);
    assert.ok(entry && entry.table.length >= 12, "the film has a table");
    const input = { url: file, extra: [], fmt: null, vtagHvc1: false };
    const job = jit.jobFor(d, entry);
    // a hint for a resume point, mid-film
    assert.equal(jit.warmSegment(d, job, input, 5), "started");
    assert.equal(job.producers.length, 1);
    assert.equal(jit.warmSegment(d, job, input, 5), "coming", "asked twice: still one producer");
    assert.equal(job.producers.length, 1);
    // it makes segment 5 and the two after it, then stops — it does not run on to the end of the film
    assert.ok(await until(() => job.producers.length === 0), "the warm-up producer stopped by itself");
    // (what it had decided reaches the disk: a run leaves job.runs once its
    // process has closed and its publish queue is drained)
    assert.ok(await until(() => job.runs.size === 0, 60000), "the warm-up's publishing finished");
    const have = segs(d);
    assert.ok(have.includes("seg00005.ts"), `segment 5 was made (${have.join(",")})`);
    assert.ok(have.length >= 1 + J.WARM_AHEAD && have.length <= 2 + J.WARM_AHEAD, `a bounded number of segments, not the film: ${have.join(",")}`);
    assert.ok(!have.includes("seg00000.ts"), "nothing before the point asked for");
    assert.equal(job.broken, null);
    assert.equal(job.readers.length, 0, "the hint was nobody's reader");
    // the viewer arrives: the segment is there
    assert.equal(jit.warmSegment(d, job, input, 5), "ready");
    const got = await jit.ensureSegment(d, job, input, 5);
    assert.ok(got && fs.existsSync(got));
    assert.equal(job.gen, 1, "no second producer was needed for it");
  } finally {
    J.dropJob(d);
    await media.remove(dir);
    forget();
  }
});

test("real ffmpeg: a viewer who arrives while the warm-up is running keeps its producer — it plays on past the warm-up's bound", { skip: media.skip }, async () => {
  forget();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-jitwarm-real2-"));
  J.setDeclinedFile(path.join(dir, "declined.json"));
  const d = path.join(dir, "warm");
  try {
    const file = media.steady();
    const buf = fs.readFileSync(file);
    const entry = await jit.tableFor(`warm2-${Date.now()}`, media.rangeOf(buf), buf.length);
    const input = { url: file, extra: [], fmt: null, vtagHvc1: false };
    const job = jit.jobFor(d, entry);
    assert.equal(jit.warmSegment(d, job, input, 0), "started");
    // the click lands at once: the same producer serves it (nothing is restarted)
    assert.ok(await jit.ensureSegment(d, job, input, 0));
    assert.equal(job.gen, 1, "the warm-up's producer served the viewer");
    // …and, a viewer's now, it is not stopped at the warm-up's bound
    const beyond = J.WARM_AHEAD + 3;
    assert.ok(await jit.ensureSegment(d, job, input, 1));
    assert.ok(await until(() => fs.existsSync(jit.segPath(d, beyond, null)), 60000), `segment ${beyond} was made by the same producer`);
    assert.equal(job.gen, 1);
    assert.equal(job.broken, null);
  } finally {
    J.dropJob(d);
    await media.remove(dir);
    forget();
  }
});

test("real ffmpeg: the pointer rests on another spot of a film that plays: that spot is made beside it, and the jump there ends the old one", { skip: media.skip }, async () => {
  forget();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-jitwarm-real3-"));
  J.setDeclinedFile(path.join(dir, "declined.json"));
  const d = path.join(dir, "warm");
  try {
    const file = media.steady();
    const buf = fs.readFileSync(file);
    const entry = await jit.tableFor(`warm3-${Date.now()}`, media.rangeOf(buf), buf.length);
    const input = { url: file, extra: [], fmt: null, vtagHvc1: false };
    const job = jit.jobFor(d, entry);
    const film = producer(job, 0, 1); // the viewer's own
    const far = entry.table.length - 2;
    assert.equal(jit.warmSegment(d, job, input, far), "started");
    const hint = job.producers[1];
    // the film plays on: neither is touched
    jit.ensureSegment(d, job, input, 1, { gone: () => true });
    assert.ok(hint.warm != null && !film.killed && job.producers.includes(film));
    // the press
    assert.ok(await jit.ensureSegment(d, job, input, far));
    assert.equal(job.producers.includes(film), false);
    assert.equal(job.gen, 1, "one start served the jump");
  } finally {
    J.dropJob(d);
    await media.remove(dir);
    forget();
  }
});

// (a film far enough ahead has no producer of its own running: the only one is the hint's. It
// was taken for the film's by the film's next request, and made four minutes nobody went to)
test("the pointer rests on another spot, and the film plays on from what it has: the warm-up stays a warm-up", async () => {
  forget();
  const job = mkJob();
  fs.mkdirSync(job.dir, { recursive: true });
  for (const k of [3, 4]) fs.writeFileSync(jit.segPath(job.dir, k, null), "x");
  const hint = Object.assign(producer(job, 600, 601), { warm: 602 });
  assert.ok(await jit.ensureSegment(job.dir, job, fakeInput, 4));
  assert.ok(hint.warm === 602 && !hint.killed && job.producers.includes(hint));
  forget();
});

// ---------- an encoder a viewer is waiting on is not starved ----------
test("real ffmpeg: an encoder runs at normal priority until the segment it was started for is out, then yields; a warm-up yields from the start", { skip: media.skip }, async () => {
  require("./support/setup").realPriorities();
  forget();
  J.setOutsideEncodes(() => 0);
  const ladder = require("../src/media/ladder");
  // (the viewers' priority: below normal where it can be raised again — on
  // Linux without root it stays normal, lib/prio.js)
  const BELOW = require("../src/lib/prio").viewer();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-jitprio-"));
  J.setDeclinedFile(path.join(dir, "declined.json"));
  const dirs = [];
  try {
    const file = media.steady();
    const buf = fs.readFileSync(file);
    const key = `prio-${Date.now()}`;
    const entry = await jit.tableFor(key, media.rangeOf(buf), buf.length);
    const base = { url: file, extra: [], fmt: null, vtagHvc1: false, audio: 0 };
    // (the full encode: the test film is too small to have a 480p rung under it)
    const input = await ladder.encInput(base, { key, name: "h264", fmt: null, audio: 0, jit });
    assert.ok(input && input.enc, "the encoded rendition can be described");

    // a viewer's request: the encoder starts un-yielded…
    const d = path.join(dir, "viewer");
    dirs.push(d);
    const job = jit.jobFor(d, entry, { enc: true });
    const waiting = jit.ensureSegment(d, job, input, 0);
    const run = job.producers[0];
    assert.ok(run && run.proc, "an encoder was started for it");
    assert.equal(run.yielding, false);
    assert.equal(os.getPriority(run.proc.pid), os.getPriority(), "the priority of the server itself while the viewer waits");
    const pid = run.proc.pid;
    assert.ok(await waiting, `the segment is made (${job.broken || "ok"})`);
    // …still at normal while its reader is right behind it (paceEncoder)…
    if (run.proc && !run.stopped && J.usage(job, run, Date.now()).lead < J.YIELD_LEAD) assert.equal(run.yielding, false, "not yet: its reader is right behind it");
    // …and steps down once it is a little ahead of it
    assert.ok(await until(() => run.yielding || run.stopped || run.ended, 60000), "it yields once ahead");
    if (run.proc && !run.stopped && !run.ended) assert.equal(os.getPriority(pid), BELOW, "below normal from then on");

    // a warm-up: nobody is waiting, it yields at once
    J.dropJob(d);
    // (a warm-up starts only once no viewer's encoder is running anywhere: the one above has to be gone)
    assert.ok(await until(() => require("../src/media/cpuwork").viewer.count() === 0, 120000), "the stopped encoder has exited");
    const dw = path.join(dir, "warm");
    dirs.push(dw);
    const wjob = jit.jobFor(dw, entry, { enc: true });
    assert.equal(jit.warmSegment(dw, wjob, input, 3), "started");
    const wrun = wjob.producers[0];
    assert.equal(wrun.yielding, true);
    assert.equal(os.getPriority(wrun.proc.pid), BELOW);
  } finally {
    for (const d of dirs) J.dropJob(d);
    const cw = require("../src/media/cpuwork");
    await until(() => cw.viewer.count() === 0 && cw.speculative.count() === 0, 120000);
    await media.remove(dir);
    J.setDeclinedFile(path.join(os.tmpdir(), "aurora-jit-declined-test.json"));
    forget();
  }
});

// ---------- the first segment fast ----------
test("real ffmpeg: an encode a viewer waits on makes its first segment at ultrafast, then hands over to the ladder's preset from the next one", { skip: media.skip }, async () => {
  forget();
  J.setOutsideEncodes(() => 0);
  const ladder = require("../src/media/ladder");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-jitfast-"));
  J.setDeclinedFile(path.join(dir, "declined.json"));
  const d = path.join(dir, "viewer");
  try {
    const file = media.steady();
    const buf = fs.readFileSync(file);
    const key = `fast-${Date.now()}`;
    const entry = await jit.tableFor(key, media.rangeOf(buf), buf.length);
    const base = { url: file, extra: [], fmt: null, vtagHvc1: false, audio: 0 };
    const input = await ladder.encInput(base, { key, name: "h264", fmt: null, audio: 0, jit });
    assert.ok(input && input.enc);
    assert.equal(J.fastArgs(["-c:v", "libx264", "-preset", "superfast"]).join(" "), `-c:v libx264 -preset ultrafast -x264-params ${J.FAST_X264}`);
    const job = jit.jobFor(d, entry, { enc: true });
    const seg0 = jit.ensureSegment(d, job, input, 4);
    const first = job.producers[0];
    assert.ok(first && first.fast, "the run a viewer waits on is the fast one");
    assert.ok(await seg0, `segment 4 made (${job.broken || "ok"})`);
    // …and the rest is made by an ordinary producer from the next segment
    assert.ok(await until(() => first.stopped && job.producers.some((r) => r !== first && !r.fast && r.fromSeg >= 5), 30000), "handed over");
    const next = job.producers.find((r) => r !== first);
    assert.equal(next.fast, false);
    const seg5 = await jit.ensureSegment(d, job, input, 5);
    assert.ok(seg5, `segment 5 made by the successor (${job.broken || "ok"})`);
    assert.ok(!job.broken, "jit's own boundary check held across the hand-over");
    // a look-ahead nobody waits on is not fast
    assert.equal(J.FAST_PRESET, "ultrafast");
  } finally {
    J.dropJob(d);
    await media.remove(dir);
    forget();
  }
});

test("the pointer rests on the line while the film is made far ahead: the film's own producer still comes back in time", async () => {
  forget();
  const job = mkJob({ title: "parked" });
  for (let k = 0; k < 20; k++) fs.writeFileSync(jit.segPath(job.dir, k, null), "x");
  job.leadParked = true; // (stopped 40 segments ahead of its viewer)
  assert.equal(jit.warmSegment(job.dir, job, fakeInput, 300, Date.now(), true), "started");
  assert.ok(await until(() => !job.producers.length));
  assert.ok(await jit.ensureSegment(job.dir, job, fakeInput, 12));
  assert.deepEqual([...job.runs].map((r) => r.asked).filter((k) => k !== 300), [20], "the first one missing, eight before the viewer is there");
  forget();
});
