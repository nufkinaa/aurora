// The stream routes when the disk under them does something: a drive that hangs, a film that is
// deleted or cut short while somebody is in it, a read that fails once.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const path = require("path");
require("./support/setup");
const until = require("./support/until");
const HOME = process.env.AURORA_HOME;
const nas = path.join(HOME, "nas");
process.env.AURORA_DRIVES_EXTRA = JSON.stringify([{ path: nas, network: true }]);
const H = require("./support/home")({ libraries: { movies: [path.join(HOME, "media", "movies"), nas], shows: [] } });

const MB = 1024 * 1024;
let base, scanner, port;
const film = (root, title, bytes, name = `${title}.mkv`) => {
  const file = path.join(root, title, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof bytes === "number" ? Buffer.alloc(bytes, 7) : bytes);
  return file;
};
const idOf = (file) => {
  for (const m of scanner.index.movies) for (const id of [m.id, ...scanner.filmCopiesOf(m.id).map((c) => c.id)]) if (scanner.resolve(id).path === file) return id;
  throw new Error(`not in the library: ${file}`);
};
// The bytes that came, and how it ended: "end" (all that was promised), "cut" (the server let go).
const get = (p, { headers = {}, waitMs = 4000 } = {}) => new Promise((resolve, reject) => {
  const agent = new http.Agent({ keepAlive: true });
  const req = http.get({ host: "127.0.0.1", port, path: p, headers, agent }, (res) => {
    let n = 0;
    const text = [];
    const over = (how) => { clearTimeout(t); agent.destroy(); resolve({ status: res.statusCode, headers: res.headers, n, how, text: Buffer.concat(text).toString() }); };
    const t = setTimeout(() => over("still waiting"), waitMs);
    res.on("data", (d) => { n += d.length; if (n < 10000) text.push(d); });
    res.on("end", () => over("end"));
    res.on("error", () => over("cut"));
  });
  req.on("error", reject);
});

const files = {};
before(async () => {
  files.long = film(H.movies, "Long Film (2001)", 3 * MB);
  files.short = film(H.movies, "Short Film (2002)", 2 * MB);
  const box = (type, body) => { const b = Buffer.alloc(8 + body.length); b.writeUInt32BE(b.length, 0); b.write(type, 4, "latin1"); body.copy(b, 8); return b; };
  // an MP4 with its index behind the film
  files.mp4 = film(H.movies, "Index Last (2003)", Buffer.concat([
    box("ftyp", Buffer.from("isom\0\0\0\0isom", "latin1")), box("mdat", Buffer.alloc(MB, 5)), box("moov", Buffer.alloc(0)),
  ]), "Index Last (2003).mp4");
  files.here = film(H.movies, "Two Drives (2004)", 4096);
  files.there = film(nas, "Two Drives (2004)", 8192, "Two Drives (2004) 2160p.mkv");
  files.dots = film(H.movies, "And Justice for All (1979)", 5000, "...And Justice for All (1979).mkv");
  fs.writeFileSync(files.dots.replace(/mkv$/, "en.srt"), "1\n00:00:01,000 --> 00:00:02,000\nhi\n");
  scanner = H.S("media/scanner");
  scanner.scan();
  base = await H.listen("routes/stream");
  port = Number(new URL(base).port);
});

// The drives as they are now: `down` holds the folder that does not answer (null: all do).
const drivesNow = (down) => {
  const { live } = H.S("lib/drives")._internals;
  live.mountsAt = Date.now();
  live.drives = [{ id: nas, mount: nas, network: true }];
  live.state.set(nas, { total: null, free: null, answering: !down, roots: {} });
};
// Every look at a file on `root` that would hold the server while it lasts, and the ones that would not.
const looksAt = (t, root) => {
  const looks = { held: [], free: [] };
  for (const [o, name, list] of [[fs, "existsSync", looks.held], [fs, "statSync", looks.held], [fs, "openSync", looks.held], [fs.promises, "stat", looks.free]]) {
    const real = o[name];
    o[name] = (p, ...rest) => { if (String(p).startsWith(root)) list.push(`${name} ${path.basename(String(p))}`); return real.call(o, p, ...rest); };
    t.after(() => { o[name] = real; });
  }
  return looks;
};

test("a goodbye does not wait for a drive that hangs: the title's other version is on one", async (t) => {
  const here = idOf(files.here);
  const there = idOf(files.there);
  const said = [];
  const remux = H.S("media/remux");
  const versions = H.S("media/versions"); // (one film in two folders is one title by its IMDb id, which nobody asks for here)
  const real = [remux.release, versions.group];
  remux.release = (id) => { said.push(id); };
  versions.group = () => ({ ids: [here, there] });
  t.after(() => { [remux.release, versions.group] = real; drivesNow(false); });
  const bye = async () => (await fetch(`${base}/stream/transcode/${here}/jit/bye`, { method: "POST" })).status;

  drivesNow(false);
  const looks = looksAt(t, nas);
  assert.equal(await bye(), 204);
  assert.deepEqual(said.sort(), [here, there].sort());
  assert.deepEqual(looks.held, [], "a drive that begins to hang now would hold the whole server");

  drivesNow(true);
  said.length = looks.free.length = 0;
  assert.equal(await bye(), 204);
  assert.deepEqual(said, [here]);
  assert.deepEqual([...looks.held, ...looks.free], [], "a drive known not to answer is not asked");

  // it stopped answering this moment and nobody knows yet
  drivesNow(false);
  said.length = 0;
  const { limits } = H.S("lib/drives");
  const wait = limits.guardTimeoutMs;
  limits.guardTimeoutMs = 200;
  const stat = fs.promises.stat;
  let hung = 0;
  fs.promises.stat = (p, ...rest) => (String(p) === files.there ? (hung++, new Promise(() => {})) : stat.call(fs.promises, p, ...rest));
  t.after(() => { limits.guardTimeoutMs = wait; fs.promises.stat = stat; });
  assert.equal(await Promise.race([bye(), new Promise((r) => { setTimeout(r, 3000, "no answer").unref(); })]), 204);
  assert.deepEqual([said, hung], [[here], 1]);
  // (the guard looks at the drive again by itself: its answer must not come in the middle of a later test)
  const { live, check } = H.S("lib/drives")._internals;
  await check(live.drives[0]);
});

test("an iPhone with an Apple TV in reach plays through a link: its goodbye frees the encoder too", async (t) => {
  const jit = H.S("media/jit");
  const airtoken = H.S("lib/airtoken");
  const id = idOf(files.long);
  const key = `${id}-${Math.floor(fs.statSync(files.long).mtimeMs)}`;
  const dir = path.join(HOME, "fake-encode");
  const job = jit.jobFor(dir, { key, table: [{ start: 0, dur: 6 }, { start: 6, dur: 6 }] }, { enc: true });
  let stopped = false;
  job.producers.push({ fromSeg: 0, nextSeg: 1, proc: { kill() { stopped = true; } } });
  t.after(() => { job.producers.length = 0; jit._internals.dropJob(dir); });
  const { token } = airtoken.mint({ title: `l:${id}` });
  jit.noteViewer(job, H.S("lib/viewer").viewerOf({ air: { viewer: airtoken.verify(token).n, title: `l:${id}` } }));
  const bye = (body) => fetch(`${base}/stream/transcode/${id}/jit/bye`, { method: "POST", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  await bye();
  await bye({ link: "no.link" });
  assert.equal(stopped, false, "the goodbye of somebody else, on another device");
  assert.equal((await bye({ link: token })).status, 204);
  assert.equal(stopped, true, "it ran on for two and a half minutes, and the next film found no encoder free");
});

test("a saved copy of a film on a drive that hangs: told to come back later, not that the copy is gone", async (t) => {
  drivesNow(true);
  t.after(() => drivesNow(false));
  const looks = looksAt(t, nas);
  const r = await get(`/offline/file/${idOf(files.there)}?q=720`, { headers: { Range: "bytes=0-99" } });
  assert.deepEqual(looks.held, []);
  assert.equal(r.status, 503); // (404 is "the copy is not there any more": the phone gives up, the website has it made again)
  assert.equal(r.headers["retry-after"], "60");
});

test("a piece of a film that was deleted meanwhile: not found, and nothing about the server's folders", async () => {
  const file = film(H.movies, "Deleted Film (2005)", 5000);
  scanner.scan();
  const id = idOf(file);
  fs.unlinkSync(file);
  const r = await get(`/stream/transcode/${id}/jit/seg00003.ts?v=copy`);
  assert.equal(r.status, 404);
  assert.equal(r.text, "Not found");
});

test("a film cut short while it is sent: the answer is broken off, so the player asks again", async (t) => {
  const { forgetStat } = H.S("lib/rangeserve");
  const disk = H.S("lib/disktype");
  const last = film(H.movies, "Cut Index (2006)", fs.readFileSync(files.mp4), "Cut Index (2006).mp4");
  scanner.scan();
  t.after(() => { disk.kindFor = () => "ssd"; });
  for (const [file, kind] of [[files.short, "ssd"], [files.short, "hdd"], [last, "ssd"]]) {
    disk.kindFor = () => kind;
    const whole = fs.readFileSync(file);
    const url = `/stream/video/${idOf(file)}`;
    forgetStat(file);
    assert.equal((await get(url)).n, whole.length);
    fs.truncateSync(file, whole.length / 2); // (a smaller copy is being written over it)
    const r = await get(url, { waitMs: 3000 });
    assert.ok(r.n < whole.length);
    assert.equal(r.how, "cut", `${path.basename(file)} on ${kind}`);
    fs.writeFileSync(file, whole);
  }
});

test("an MP4 that could not be opened once: that request fails, and the next has the same film as ever", async (t) => {
  const file = film(H.movies, "Locked Once (2007)", fs.readFileSync(files.mp4), "Locked Once (2007).mp4");
  scanner.scan();
  const real = fs.promises.open;
  t.after(() => { fs.promises.open = real; });
  fs.promises.open = async (p, ...rest) => {
    if (p !== file) return real(p, ...rest);
    fs.promises.open = real;
    throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
  };
  const url = `/stream/video/${idOf(file)}`;
  const headers = { Range: "bytes=0-39" };
  assert.equal((await get(url, { headers })).status, 500);
  const r = await get(url, { headers });
  assert.equal(r.status, 206);
  assert.equal(r.text.slice(24, 28), "moov", "the index is in front");
});

test("AirPlay: a subtitle that lands while an Apple TV plays does not change what its menu opens", async () => {
  const file = film(H.movies, "Spoken Film (2008)", 5000);
  const srt = (lang, words) => fs.writeFileSync(file.replace(/\.mkv$/, `.${lang}.srt`), `1\n00:00:01,000 --> 00:00:02,000\n${words}\n`);
  srt("es", "Hola");
  srt("fr", "Bonjour");
  scanner.scan();
  const id = idOf(file);
  const menu = async () => [...(await get(`/stream/airplay/${id}/master.m3u8?v=copy`)).text.matchAll(/NAME="([^"]*)".*URI="([^"]*)"/g)].map((m) => ({ name: m[1], uri: m[2] }));
  const words = async (uri) => {
    const list = await get(`/stream/airplay/${id}/${uri}`);
    const vtt = list.text.split("\n").find((l) => /^\d+\.vtt/.test(l));
    return (await get(`/stream/airplay/${id}/sub/${vtt}`)).text;
  };
  const before = await menu();
  assert.equal(before.length, 2);
  srt("en", "Hello");
  srt("de", "Guten Tag");
  scanner.scan();
  assert.equal((await menu()).length, 4);
  for (const { name, uri } of before) assert.match(await words(uri), /Spanish|es/i.test(name) ? /Hola/ : /Bonjour/, `${name} (${uri})`);
  // the one showing on the iPhone, whose list keeps the order it was opened with (public/js/airplay.js)
  const first = async (q) => /NAME="([^"]*)"[^\n]*DEFAULT=YES/.exec((await get(`/stream/airplay/${id}/master.m3u8?v=copy&${q}`)).text)?.[1];
  for (const [i, { name, uri }] of before.entries()) assert.equal(await first(`sub=${i}&s=${/s=([\w-]+)/.exec(uri)[1]}`), name);
  assert.ok(await first("sub=1"), "an older page says its place alone");
  // the chosen one leads the list, and is the only one of its language a TV may pick by itself
  srt("fr.forced", "Bonsoir");
  scanner.scan();
  const french = (await menu()).filter((m) => /^French/.test(m.name));
  assert.equal(french.length, 2);
  for (const { name, uri } of french) {
    const lines = (await get(`/stream/airplay/${id}/master.m3u8?v=copy&sub=0&s=${/s=([\w-]+)/.exec(uri)[1]}`)).text.split("\n").filter((l) => /TYPE=SUBTITLES/.test(l));
    assert.equal(lines.length, 5);
    assert.ok(lines[0].includes(`NAME="${name}"`) && /DEFAULT=YES,AUTOSELECT=YES/.test(lines[0]), lines[0]);
    assert.equal(lines.filter((l) => /NAME="French/.test(l) && /AUTOSELECT=YES/.test(l)).length, 1);
    assert.equal(lines.filter((l) => /AUTOSELECT=YES/.test(l)).length, 4, "one per language");
  }
  // (a master from before this version named them by their place alone)
  assert.match(await words("sub/0.m3u8"), /-->/);
});

// Asks for a file and takes nothing of it after the first bytes: a device that fell asleep, a slow line.
const asleep = async (p) => {
  const agent = new http.Agent({ keepAlive: true });
  const res = await new Promise((resolve, reject) => http.get({ host: "127.0.0.1", port, path: p, agent }, resolve).on("error", reject));
  assert.equal(res.statusCode, 200);
  res.on("error", () => {});
  res.pause();
  return { gone: () => agent.destroy(), res };
};
const big = (name) => { // (more than two sockets hold)
  const file = path.join(HOME, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "");
  fs.truncateSync(file, 64 * MB);
  return file;
};

test("a file made overnight goes out like the film itself: a device that fell asleep in it is let go", async (t) => {
  const rangeserve = H.S("lib/rangeserve");
  const file = big("overnight.mp4");
  t.mock.method(H.S("media/prepared"), "fileFor", () => file);
  await until(() => rangeserve.counters().open === 0, "nobody else is on");
  const tv = await asleep("/stream/prepared/any?k=copy");
  t.after(tv.gone);
  assert.equal(rangeserve.counters().open, 1);
  const now = Date.now();
  rangeserve._internals.sweep(now, 1000); // first look: notes the count
  assert.equal(rangeserve._internals.sweep(now + 2000, 1000), 1, "let go");
  await until(() => rangeserve.counters().open === 0, "its connection is closed");
});

test("a film whose name begins with dots can be downloaded as it can be played, and its subtitle too", async () => {
  const id = idOf(files.dots);
  assert.equal((await get(`/stream/video/${id}`)).n, 5000, "it plays");
  const r = await get(`/stream/download/${id}`);
  assert.deepEqual([r.status, r.n, r.how], [200, 5000, "end"]);
  assert.equal(r.headers["content-disposition"], 'attachment; filename="...And Justice for All (1979).mkv"');
  const [sub] = scanner.index.movies.find((m) => m.id === id).subtitles;
  const s = await get(`/stream/download/${id}/sub/${sub.url.split("/").pop()}`);
  assert.equal(s.status, 200);
  assert.match(s.text, /hi/);
});

test("the picture of a film whose name begins with dots, where it is sent as it is", async () => {
  const cover = files.dots.replace(/mkv$/, "jpg");
  fs.writeFileSync(cover, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 7)]));
  scanner.scan();
  const { cover: url } = scanner.index.movies.find((m) => m.id === idOf(files.dots));
  assert.match(url, /^\/img\//);
  const r = await get(url);
  assert.deepEqual([r.status, r.n], [200, 3004]);
});

test("a phone goes on fetching its copy while the film's own drive is away for a moment", async (t) => {
  const offline = H.S("media/offline");
  const id = idOf(files.short);
  const copy = big(path.relative(HOME, offline._internals.outFileFor(id, files.short, "720")));
  t.after(() => fs.rmSync(copy, { force: true }));
  const dir = path.dirname(files.short);
  fs.renameSync(dir, `${dir}-away`);
  t.after(() => fs.renameSync(`${dir}-away`, dir));
  const r = await get(`/offline/file/${id}?q=720`, { headers: { Range: "bytes=1000-1999" } });
  assert.deepEqual([r.status, r.n], [206, 1000]); // (404 is "the copy is gone": the phone gives up, the website asks for a new one and hears "not found")
  assert.equal((await get(`/offline/file/${id}?q=480`)).status, 404, "one that was never made");
});

test("a copy that is still on its way to a phone is not cleared away, however long its line takes", async () => {
  const offline = H.S("media/offline");
  const id = idOf(files.long);
  const copy = big(path.relative(HOME, offline._internals.outFileFor(id, files.long, "720")));
  const hours = (h) => fs.utimesSync(copy, new Date(Date.now() - h * 3600e3), new Date(Date.now() - h * 3600e3));
  const phone = await asleep(`/offline/file/${id}?q=720`);
  hours(13);
  offline.sweep();
  assert.ok(fs.existsSync(copy), "thirteen hours after it was asked for, and not there yet");
  phone.gone(); // its line drops; it asks for the rest in a moment
  await until(() => Date.now() - fs.statSync(copy).mtimeMs < 3600e3, "the server saw it go");
  offline.sweep();
  assert.ok(fs.existsSync(copy));
  hours(13); // nobody came back
  offline.sweep();
  assert.ok(!fs.existsSync(copy), "then it goes as ever");
});

// Room is made within seconds (jit.js whenShort, remux.js keepRoom): the apps wait and ask again when they
// are told to, and take a refusal without a time for a film that does not play here.
test("a disk that is nearly full: every stream that would have to be made says when to ask again", async (t) => {
  const config = H.S("config");
  if (!config.ffmpegAvailable) return t.skip("needs ffmpeg");
  const { free } = H.S("lib/disk")._internals;
  const dirs = [config.CACHE_DIR, H.S("media/remux").HLS_ROOT];
  for (const d of dirs) free.set(d, { bytes: 1.5e9, at: Date.now(), refreshing: true });
  t.after(() => { for (const d of dirs) free.delete(d); });
  const id = idOf(files.long);
  for (const p of ["jit/index.m3u8", "jit/master.m3u8?top=h264", "0/index.m3u8?v=copy", "60/index.m3u8?v=h264&seek=1"]) {
    const r = await get(`/stream/transcode/${id}/${p}`);
    assert.deepEqual([p, r.status, Number(r.headers["retry-after"]) > 0], [p, 503, true]);
    assert.match(r.text, /disk is nearly full/);
  }
});
