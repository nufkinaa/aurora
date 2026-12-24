// tools/runtime/answers.js, the gate a new version of the server has to pass: the same version against
// itself is no difference, whatever a clock or chance puts in an answer; one changed answer is found.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const zlib = require("zlib");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");
const { diff, compare, noiseOf, real, names, view, shape } = require("../tools/runtime/compare");
const { client, run, choose, routesOf, reached } = require("../tools/runtime/answers");

const places = (d) => d.map((x) => `${x.kind} ${x.at}`);
const json = (v, headers = []) => ({ status: 200, headers: ["Content-Type", "application/json; charset=utf-8", ...headers], body: Buffer.from(typeof v === "string" ? v : JSON.stringify(v)) });

test("two answers: every kind of difference is found, at its place", () => {
  assert.deepEqual(places(diff({ a: 1 }, { a: 2 })), ["value .a"]);
  assert.deepEqual(places(diff({ a: 1 }, {})), ["gone .a"]);
  assert.deepEqual(places(diff({}, { a: 1 })), ["new .a"]);
  assert.deepEqual(places(diff({ a: 1 }, { a: "1" })), ["type .a"]);
  assert.deepEqual(places(diff({ a: [] }, { a: null })), ["type .a"]);
  assert.deepEqual(places(diff([1, 2], [1])), ["length .length"]);
  assert.deepEqual(places(diff({ a: 1, b: 2 }, { b: 2, a: 1 })), ["order "], "an app may read the first field");
  assert.deepEqual(diff({ a: [{ b: 1 }] }, { a: [{ b: 1 }] }), []);
});

test("a time both read off the clock is the same; another day is not, nor a size", () => {
  const now = Date.now();
  assert.deepEqual(diff({ at: now, iso: new Date(now).toISOString(), s: Math.round(now / 1000) }, { at: now + 900, iso: new Date(now + 900).toISOString(), s: Math.round(now / 1000) + 1 }), []);
  assert.deepEqual(places(diff({ at: now }, { at: now - 86400000 })), ["value .at"]);
  assert.deepEqual(places(diff({ at: now }, { at: new Date(now).toISOString() })), ["type .at"], "a number that became a text");
  assert.deepEqual(places(diff({ day: "2026-12-23" }, { day: "2026-12-24" })), ["value .day"]);
  assert.deepEqual(places(diff({ size: 1000 }, { size: 1001 })), ["value .size"]);
});

test("what two old servers answer differently is chance; what changes its kind is not", () => {
  const old = { items: [{ id: 1, n: 5 }, { id: 2, n: 6 }], up: 3 }, again = { items: [{ id: 1, n: 9 }, { id: 2, n: 6 }], up: 4 };
  const noise = noiseOf(diff(old, again));
  assert.deepEqual(real(diff(old, { items: [{ id: 1, n: 5 }, { id: 2, n: 1 }], up: 9 }), noise), [], "the same field of another row");
  assert.deepEqual(places(real(diff(old, { items: [{ id: 1, n: 5 }, { id: 3, n: 1 }], up: 9 }), noise)), ["value .items.1.id"]);
  assert.deepEqual(places(real(diff(old, { items: [{ id: 1, n: 5 }, { id: 2, n: "6" }], up: null }), noise)), ["type .items.1.n", "type .up"]);
  // a list that is now longer, now shorter: nothing in it can be laid side by side, the rest can
  const loose = noiseOf(diff({ log: ["a", "b"], v: 1 }, { log: ["a"], v: 1 }));
  assert.deepEqual(places(real(diff({ log: ["a", "b"], v: 1 }, { log: ["x", "y", "z"], v: 2 }), loose)), ["value .v"]);
});

test("chance in every row of a long answer does not hide what changed behind it", () => {
  const answer = (last) => ({ films: Array.from({ length: 1200 }, (_, i) => ({ id: i, rank: Math.random() })), shows: [{ title: last }] });
  const old = answer("Silent River");
  assert.deepEqual(places(real(diff(old, answer("Silent Rivers")), noiseOf(diff(old, answer("Silent River"))))), ["value .shows.0.title"]);
});

test("one line of a page that is chance says nothing about the other lines", () => {
  const page = (...lines) => view({ status: 200, headers: ["Content-Type", "text/html"], body: Buffer.from(lines.join("\n")) });
  const old = page("nonce 1", "hello"), noise = noiseOf(compare(old, page("nonce 2", "hello")));
  assert.deepEqual(places(real(compare(old, page("nonce 3", "bye")), noise)), ["value .body.lines.1"]);
  assert.deepEqual(places(real(compare(old, page("nonce 3", "hello")), noise)), []);
});

test("a server's port or code that is also a number in its answer leaves the answer readable", () => {
  const known = names(); known.set(50001, "port");
  const body = { url: "http://127.0.0.1:50001/x", "50001": 1, sizeBytes: 50001, films: Array.from({ length: 300 }, (_, i) => ({ title: `Film ${i}` })) };
  assert.deepEqual(view(json(body), known).body, { url: "http://127.0.0.1:<port>/x", "<port>": 1, sizeBytes: 50001, films: body.films });
  // (and one that is no JSON is compared to its end)
  const broken = (end) => view(json(`{${"x".repeat(3000)}\n${end}`)).body;
  assert.equal(diff(broken("a"), broken("b")).length, 1);
});

test("names a server made up by chance are one word; a word that only contains one is not touched", () => {
  const a = names(), b = names();
  a.set("K7QX", "party"); b.set("ZZ31", "party"); a.set(null, "nothing"); a.set("ab", "too short to be told from any word");
  const of = (n, code) => view(json({ code, url: `/party/${code}`, other: `${code}x`, ab: 1 }), n).body;
  assert.deepEqual(of(a, "K7QX"), { code: "<party>", url: "/party/<party>", other: "K7QXx", ab: 1 });
  assert.deepEqual(places(diff(of(a, "K7QX"), of(b, "ZZ31"))), ["value .other"]);
});

test("the answer as it is compared: unpacked, without its date, with the spelling of names and of JSON", () => {
  const plain = view(json({ a: 1 }, ["ETag", 'W/"1"', "Date", "Wed, 23 Dec 2026 10:00:00 GMT", "Server-Timing", "app;dur=3.1"]));
  assert.deepEqual(plain, { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", ETag: 'W/"1"', "Server-Timing": "app" }, body: { a: 1 } });
  for (const [enc, pack] of [["br", zlib.brotliCompressSync], ["gzip", zlib.gzipSync], ["deflate", zlib.deflateSync]]) {
    const packed = pack(Buffer.from('{"a":1}'));
    const v = view({ status: 200, headers: ["Content-Type", "application/json", "Content-Encoding", enc, "Content-Length", String(packed.length)], body: packed });
    assert.deepEqual(v.body, { a: 1 }, enc);
    assert.equal(v.headers["Content-Length"], undefined, "how small it was packed is not the answer");
  }
  assert.match(view({ status: 200, headers: ["Content-Type", "application/json", "Content-Encoding", "gzip"], body: Buffer.from("no gzip") }).error, /cannot be unpacked/);
  assert.deepEqual(places(compare(view(json({ a: 1 })), view(json('{"a": 1}')))), ["new .spelling"], "the same JSON, other bytes");
  assert.deepEqual(places(compare(view(json({ a: 1 }, ["ETag", '"1"'])), view(json({ a: 1 }, ["Etag", '"1"'])))), ["gone .headers.ETag", "new .headers.Etag"]);
  // where the body differs its tag and length say nothing more; where it does not, they do
  assert.deepEqual(places(compare(view(json({ a: 1 }, ["ETag", '"1"'])), view(json({ a: 2 }, ["ETag", '"2"'])))), ["value .body.a"]);
  assert.deepEqual(places(compare(view(json({ a: 1 }, ["ETag", '"1"'])), view(json({ a: 1 }, ["ETag", '"2"'])))), ["value .headers.ETag"]);
  assert.deepEqual(places(compare(view(json({ a: 1, now: Date.now() }, ["ETag", '"1"'])), view(json({ a: 1, now: Date.now() + 9 }, ["ETag", '"2"'])))), [], "two clocks, so two tags");
  // the packed answer to HEAD and a 304 have no body to unpack
  assert.equal(view({ status: 200, headers: ["Content-Type", "application/json", "Content-Encoding", "gzip"], body: Buffer.alloc(0) }).error, undefined);
  const bytes = (b) => view({ status: 206, headers: ["Content-Type", "video/x-matroska"], body: Buffer.from(b) });
  assert.deepEqual(places(compare(bytes([1, 2, 3]), bytes([1, 2, 4]))), ["value .body.sha1"]);
  // a file made on the way: its tag is its size and its date
  const file = (tag) => view({ status: 200, headers: ["Content-Type", "image/webp", "ETag", tag], body: Buffer.from([1]) });
  assert.deepEqual(places(compare(file('W/"2ba8-1a2a4549331"'), file('W/"2ba8-1a2a4549327"'))), []);
  assert.deepEqual(places(compare(file('W/"2ba8-1a2a4549331"'), file('W/"2ba9-1a2a4549327"'))), ["value .headers.ETag"]);
  assert.deepEqual(places(compare(file('W/"2ba8-1a2a4549331"'), file('W/"2ba8-18bcfe56800"'))), ["value .headers.ETag"]);
  assert.deepEqual(shape({ a: [{ b: 1 }, { b: 2 }], c: null, d: [] }), { a: [{ b: "number" }], c: "null", d: [] });
});

test("a time inside a text is a time, and what is drawn by lot is not a difference", () => {
  const cookie = (at) => `aurora_kid=eff000000001.${at}; Path=/`;
  assert.deepEqual(diff({ c: cookie(1798052138644) }, { c: cookie(1798052139000) }), []);
  assert.equal(diff({ c: cookie(1798052138644) }, { c: cookie(1798052138644).replace("0001", "0002") }).length, 1);
  assert.equal(diff({ c: cookie(1798052138644) }, { c: cookie(1798042138644) }).length, 1, "hours apart is another time");
  const left = (a, b, luck) => places(real(diff({ body: a }, { body: b }), new Set(), luck));
  assert.deepEqual(left({ tookMs: 1, q: "a" }, { tookMs: 2, q: "b" }), ["value .body.q"]);
  assert.deepEqual(left({ tookMs: 1 }, { tookMs: "2" }), ["type .body.tookMs"]);
  // a placeholder that was not ready yet, against one that is another picture, against none at all
  assert.deepEqual(left({ _blur: { "/img/a.1": "x" } }, { _blur: { "/img/a.1": "x", "https://b.c/2.jpg": "y" } }), []);
  assert.deepEqual(left({ _blur: { "/img/a.1": "x" } }, { _blur: { "/img/a.1": "y" } }), ["value .body._blur./img/a.1"]);
  assert.deepEqual(left({ _blur: { a: "x" } }, {}), ["gone .body._blur"]);
  const pictures = (n) => ({ _blur: Object.fromEntries(Array.from({ length: n }, (_, i) => [`/img/${i}`, "x"])) });
  assert.deepEqual(left(pictures(40), pictures(33)), []);
  assert.deepEqual(left(pictures(40), pictures(8)), ["length .body._blur.length"], "a version that sends hardly any");
  // (which subtitle fits is known in the made-up household, so it has to be the same)
  assert.deepEqual(left({ subtitles: [{ lang: "en" }] }, { subtitles: [{ lang: "en", star: true }] }), ["new .body.subtitles.0.star"]);
  assert.deepEqual(left({ deck: [{ key: "a" }], n: 1 }, { deck: [{ key: "b" }, { key: "c" }], n: 2 }, /\.deck\b/), ["value .body.n"]);
  assert.deepEqual(left({ deck: ["a"] }, { deck: [1] }, /\.deck\b/), ["type .body.deck.0"], "what kind of thing it is still counts");
});

// ---------------------------------------------------------------- whole servers, small ones
// change(name, answer): what this version answers instead
const house = async (t, { change = (_, x) => x, chance = false, slow = 0, stumbles = 0, mute = false } = {}) => {
  let asked = 0, saved = 0;
  const secret = crypto.randomBytes(8).toString("hex");
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      const name = `${req.method} ${req.url.split("?")[0]}`;
      let out = { "GET /api/me": { you: req.headers["x-session"] || req.headers.cookie || null, app: req.headers["x-aurora-app"] || null, now: Date.now() },
        "POST /api/begin": { code: secret }, "GET /api/list": { rows: [{ title: "Silent River", rank: chance ? Math.random() : 1 }], late: asked >= slow, saved, at: `http://127.0.0.1:${srv.address().port}/x` },
        "POST /api/save": { ok: true } }[name];
      if (name === "GET /api/list") asked++;
      if (name === "POST /api/save") saved += JSON.parse(body).n;
      if (req.url.startsWith("/api/code/")) out = { found: req.url === `/api/code/${secret}`, code: req.url.slice(10) };
      if (name === "GET /api/kept") {
        res.setHeader("ETag", '"kept"');
        if (req.headers["if-none-match"] === '"kept"') { res.statusCode = 304; return res.end(); }
        out = { kept: true };
      }
      if (!out) { res.statusCode = 404; out = { error: "none" }; }
      if (name === "GET /api/list" && asked <= stumbles) { res.statusCode = 503; out = { error: "busy" }; }
      out = change(name, out);
      res.setHeader("Content-Type", "application/json");
      res.end(typeof out === "string" ? out : JSON.stringify(out));
    });
  });
  const wss = new WebSocketServer(mute ? { noServer: true } : { server: srv });
  const lines = new Set();
  if (mute) srv.on("upgrade", (_, socket) => lines.add(socket)); // (taken, and never answered)
  wss.on("connection", (ws) => ws.on("message", (d) => { let m = null; try { m = JSON.parse(d); } catch { return; } ws.send(JSON.stringify({ type: "library_updated" })); if (m.type === "hello") ws.send(JSON.stringify(change("hello", { type: "hello_ok", code: secret }))); if (m.type === "join") ws.send(JSON.stringify({ type: "joined", right: m.code === secret })); }));
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const port = srv.address().port;
  t.after(() => { for (const c of wss.clients) c.terminate(); for (const s of lines) s.destroy(); srv.closeAllConnections(); srv.close(); });
  return client({ url: `http://127.0.0.1:${port}`, port, session: (i) => ({ "X-Session": `session-${i}` }), profile: (i) => `person-${i}`, patience: 300 }, "a house");
};
const questions = [
  { name: "me on a TV", group: "a", p: "/api/me", who: 0, app: "tv" }, { name: "me on the website", group: "a", p: "/api/me", who: 1, app: "web" }, { name: "nobody", group: "a", p: "/api/me", who: null },
  { name: "begin", group: "a", m: "POST", p: "/api/begin", b: {}, learn: (j, m) => { m.v.code = m.name(j.code, "code"); } }, { name: "what began", group: "a", p: (m) => `/api/code/${m.v.code}` },
  { name: "save", group: "a", m: "POST", p: "/api/save", b: { n: 3 } }, { name: "list", group: "a", p: "/api/list" }, { name: "kept", group: "a", p: "/api/kept" }, { name: "none", group: "a", p: "/api/none" },
  { name: "talk", group: "a", talk: [{ on: "x", open: { who: 0, app: "tv" } }, { on: "x", say: { type: "hello" }, learn: (msgs, m) => { m.v.said = msgs[0].code; } }, { on: "x", say: (m) => ({ type: "join", code: m.v.said }) }, { on: "x", say: "{not JSON" }] },
  { name: "no HTTP", group: "a", raw: "hello\r\n\r\n" },
];
const ask = async (t, change, { chance = false, slow = [0, 0, 0], stumbles = 0, mute = false, control = true } = {}) => {
  const [before, after, again] = await Promise.all([house(t, { chance, slow: slow[0] }), house(t, { chance, change, slow: slow[1], mute }), house(t, { chance, slow: slow[2], stumbles })]);
  const r = await run({ before, after, control: control ? again : null, questions, waits: [5, 10] });
  for (const c of [before, after, again]) c.close();
  return r;
};

test("the same version against itself: no difference, though the clock, the ports and the codes differ", async (t) => {
  const r = await ask(t, undefined, { chance: true });
  assert.deepEqual(r.different.map((d) => [d.name, places(d.diffs)]), []);
  assert.equal(r.of, questions.length);
  assert.deepEqual(r.chance.map((c) => [c.name, c.places]), [["list", ["value .body.rows.n.rank"]]], "and it says what it left out");
  assert.equal(r.same, questions.length - 1);
});

test("a planted change in one answer is found, and only that one", async (t) => {
  const planted = [
    ["GET /api/list", (x) => ({ ...x, rows: [{ ...x.rows[0], title: "Silent Rivers" }] }), "list", "value .body.rows.0.title"],
    ["GET /api/list", ({ saved, ...x }) => x, "list", "gone .body.saved"],
    ["POST /api/save", () => '{"ok": true}', "save", "new .spelling"],
    ["GET /api/me", (x) => ({ ...x, now: x.now - 3600000 }), "me on a TV", "value .body.now"],
    ["hello", (x) => ({ ...x, code: 5 }), "talk", "type .body.steps.1.x hello_ok.0.code"],
  ];
  for (const [at, how, question, where] of planted) {
    const r = await ask(t, (name, x) => (name === at ? how(x) : x), { chance: true });
    const d = r.different.find((x) => x.name === question);
    assert.ok(d, `${question}: not found`);
    assert.ok(places(d.diffs).includes(where), `${question}: ${places(d.diffs)}`);
    if (question === "list" || question === "save") assert.deepEqual(r.different.map((x) => x.name), [question]);
  }
});

test("a new answer under the old tag is said: an app that holds the old one never sees it", async (t) => {
  const r = await ask(t, (name, x) => (name === "GET /api/kept" ? { kept: "otherwise" } : x));
  assert.deepEqual(r.different.map((d) => [d.name, d.held]), [["kept", true]]);
});

test("a server that was only not ready yet is asked again, and named", async (t) => {
  const r = await ask(t, undefined, { slow: [0, 2, 0] });
  assert.deepEqual([r.different.length, r.late], [0, ["list"]]);
});

test("an old server that stumbled once is asked again, and hides nothing; one that never agrees with the other is named", async (t) => {
  const other = (name, x) => (name === "GET /api/list" ? { ...x, late: "no" } : x);
  assert.deepEqual((await ask(t, undefined, { stumbles: 1 })).late, ["list"]);
  const r = await ask(t, other, { stumbles: 1 });
  assert.deepEqual([r.different.map((d) => d.name), r.unknown], [["list"], []]);
  const never = await ask(t, other, { stumbles: 99 });
  assert.deepEqual([never.different, never.unknown], [[], ["list"]]);
});

test("a server that takes the socket and never answers is a difference, not a wait without an end", { timeout: 20000 }, async (t) => {
  const r = await ask(t, undefined, { mute: true });
  assert.deepEqual(r.different.map((d) => d.name), ["talk"]);
});

test("--only: with a question go those that leave something for it; a word no question has is an error", () => {
  const all = [{ name: "admin: overview", group: "admin" }, { name: "admin: the door open", group: "admin", m: "POST" }, { name: "open house: begin", group: "open house", m: "POST", needs: "admin: the door open" }, { name: "open house: me", group: "open house", needs: "admin: the door open" }, { name: "page: /", group: "page" }];
  const of = (only) => choose(all, only).map((q) => q.name);
  assert.deepEqual(of(null), all.map((q) => q.name));
  assert.deepEqual(of("OPEN HOUSE: me"), ["admin: the door open", "open house: begin", "open house: me"]);
  assert.deepEqual(of("page"), ["page: /"]);
  assert.throws(() => of("no such word"), /no question has "no such word"/, "it ended with 0, no difference");
});

test("without the third server chance counts as a difference", async (t) => {
  const r = await ask(t, undefined, { chance: true, control: false });
  assert.deepEqual(r.different.map((d) => d.name), ["list"]);
});

test("the routes of a version are read from its code, and which of them were asked", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-answers-test-"));
  try {
    fs.mkdirSync(path.join(root, "src", "routes"), { recursive: true });
    fs.writeFileSync(path.join(root, "server.js"), 'app.get("/healthz", x);\napp.get("*", y);');
    fs.writeFileSync(path.join(root, "src", "routes", "a.js"), 'const BASE = "/clip/v1";\nrouter.get("/api/item/:id", x);\nrouter.post("/api/item/:id", x);\nrouter.get("/api/item/none", x);\nrouter.get(`${BASE}/ping`, x);');
    const routes = routesOf(root);
    assert.deepEqual(routes, ["GET /api/item/:id", "GET /api/item/none", "GET /clip/v1/ping", "GET /healthz", "POST /api/item/:id"]);
    assert.deepEqual([...reached(routes, [["GET", "/api/item/none?x=1"], ["HEAD", "/healthz"]])], ["GET /api/item/none", "GET /healthz"]);
    assert.deepEqual([...reached(routes, [["GET", "/api/item/5"]])], ["GET /api/item/:id"]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("every question can be put: an address, a conversation or bytes, and no two with one name", () => {
  const ids = (n, w) => Array.from({ length: n }, (_, i) => `${w}${String(i).padStart(11, "0")}`);
  const ds = { sessions: ids(6, "p").map((profileId) => ({ profileId, sid: "s" })), sample: { jit: "jit000000000", film: { id: "f" }, show: { id: "show00000000", imdbId: "tt0000002" }, episode: "e", films: ids(20, "f"), episodes: ids(20, "e"), catalogue: ids(20, "c").map((x, i) => ({ type: i % 2 ? "movie" : "show", imdbId: `tt00000${10 + i}`, title: x })) } };
  const all = require("../tools/runtime/questions")(ds);
  assert.ok(all.length > 500, String(all.length));
  for (const q of all) assert.equal([q.p, q.talk, q.raw].filter(Boolean).length, 1, q.name);
  const twice = all.map((q) => q.name).filter((n, i, a) => a.indexOf(n) !== i);
  assert.deepEqual(twice, []);
  for (const q of all) if (q.needs) assert.ok(all.findIndex((x) => x.name === q.needs) < all.indexOf(q) && all.some((x) => x.name === q.needs), `${q.name} needs ${q.needs}`);
  assert.deepEqual(all.filter((q) => /torrent|\/drives|\/net\/|update\/restart/.test(String(q.p))).map((q) => q.name), [], "nothing that reaches out of the test");
  const dealt = (key, _blur) => ({ body: { session: { deck: [{ key }], round: 1 }, ...(_blur ? { _blur } : {}) } });
  assert.deepEqual(real(diff(dealt("a", { "/img/a": "x" }), dealt("b")), new Set(), all.find((q) => q.name === "tonight: the result").luck), [], "other titles, other pictures");
  for (const app of ["web", "tv", "phone", "old", "none"]) assert.ok(all.some((q) => q.app === app), app);
});

// ---------------------------------------------------------------- the private server itself
const { start } = require("../tools/backend-perf/instance");
test("a private server runs the code of another folder, by itself, and leaves neither a folder nor a link", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-answers-test-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const tree = path.join(tmp, "tree"), seedDir = path.join(tmp, "seed"), blurDir = path.join(tmp, "blur");
  for (const d of [path.join(tree, "src"), path.join(tree, "public", "js"), seedDir, blurDir, path.join(tmp, "films")]) fs.mkdirSync(d, { recursive: true });
  for (const n of ["a", "b"]) fs.writeFileSync(path.join(blurDir, `${n}.b64`), n);
  fs.writeFileSync(path.join(tree, "package.json"), "{}");
  fs.writeFileSync(path.join(tree, "CHANGELOG.md"), "");
  fs.writeFileSync(path.join(tree, "public", "app.apk"), "big");
  fs.writeFileSync(path.join(tree, "public", "js", "a.js"), "1");
  fs.writeFileSync(path.join(tree, "src", "who.js"), 'module.exports = "the other folder";');
  fs.writeFileSync(path.join(tree, "server.js"), `const fs = require("fs"), path = require("path"), cp = require("child_process");
const c = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8"));
fs.writeFileSync(path.join(__dirname, "data", "cache", "blur", "made-here.b64"), "x");
require("http").createServer((q, r) => { const said = { who: require("./src/who"), ws: require.resolve("ws"), public: fs.readdirSync(path.join(__dirname, "public")), blur: fs.readdirSync(path.join(__dirname, "data", "cache", "blur")).sort(), node: process.version, env: Object.keys(process.env).filter((k) => /^(INVOCATION_ID|AURORA_TEST_X|NODE_TEST_CONTEXT)$/.test(k)), git: process.env.GIT_DIR, mtime: Math.round(fs.statSync(path.join(__dirname, "public", "js", "a.js")).mtimeMs) };
  if (q.url !== "/engine") return r.end(JSON.stringify(said));
  cp.spawn("aria2c", ["--version"]).on("error", (e) => r.end(JSON.stringify({ code: e.code, path: e.path }))); }).listen(c.port, "127.0.0.1");`);
  process.env.INVOCATION_ID = "x"; process.env.AURORA_TEST_X = "x";
  t.after(() => { delete process.env.INVOCATION_ID; delete process.env.AURORA_TEST_X; });
  const ds = { seedDir, blurDir, library: { movies: path.join(tmp, "films"), shows: path.join(tmp, "films") }, sessions: [{ profileId: "p", sid: "s" }] };
  const links = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isSymbolicLink() ? [e.name] : e.isDirectory() ? links(path.join(dir, e.name)) : []));
  for (const round of [1, 2]) {
    const srv = await start({ ds, ref: tree, probe: "off", sameTimes: true });
    try {
      assert.deepEqual(links(srv.root), [], "nothing in its folder is a link");
      const said = await (await fetch(srv.url)).json();
      assert.equal(said.who, "the other folder");
      assert.deepEqual(said.public, ["js"], "an app's package is not carried along");
      assert.match(said.ws, /node_modules/, "found further up, as every program finds it");
      assert.deepEqual(said.blur, ["a.b64", "b.b64", "made-here.b64"], `round ${round}`);
      assert.deepEqual([said.env, said.mtime], [[], 1.7e12]);
      assert.equal(said.git, path.join(srv.root, "no-git"));
      assert.deepEqual(await (await fetch(`${srv.url}/engine`)).json(), { code: "ENOENT", path: "no-such-program-fence" }, "the download engine never starts");
    } finally { await srv.stop(); }
    assert.equal(fs.existsSync(srv.root), false);
    assert.deepEqual(fs.readdirSync(blurDir).sort(), ["a.b64", "b.b64"], "what a server makes stays its own");
    assert.equal(fs.readdirSync(tmp).filter((n) => n.startsWith("blur.spare-")).length, 1, "its folder is kept for the next one");
  }
});

// ---------------------------------------------------------------- the made-up household
const { execFileSync, spawn, spawnSync } = require("child_process");
const ROOT = path.join(__dirname, "..");
const { which } = require("../tools/backend-perf/lib");
const DAY = 86400000;
// (its own folder for each: the tools' one is shared by everybody who measures on this machine)
const household = (work, days = 0) => ["-e", `const now = Date.now; Date.now = () => now() + ${days * DAY};
  const ds = require("./tools/backend-perf/dataset").build({ films: 6, shows: 1, episodes: 4, profiles: 5, rows: 30, usageMb: 0.01 });
  console.log("DS " + JSON.stringify({ seedDir: ds.seedDir, sessions: ds.sessions, now: Date.now() }));`];
const said = (out) => JSON.parse(/^DS (.*)$/m.exec(out)[1]);
// (the pictures' placeholders are there: eight thousand small files are not what is tried here)
const workFolder = (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-household-test-"));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  fs.mkdirSync(path.join(work, "blur2-6-1x4"));
  fs.writeFileSync(path.join(work, "blur2-6-1x4", ".ready"), "0");
  return work;
};

// (a server whose code is only this; it finds its port in config.json)
const tinyServer = (t, code) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-answers-test-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  for (const d of ["tree/src", "tree/public", "seed", "films"]) fs.mkdirSync(path.join(tmp, d), { recursive: true });
  for (const f of ["package.json", "CHANGELOG.md"]) fs.writeFileSync(path.join(tmp, "tree", f), "{}");
  fs.writeFileSync(path.join(tmp, "tree", "server.js"), `const c = require("./config.json"), fs = require("fs"), http = require("http"), started = ${JSON.stringify(path.join(tmp, "started"))};\n${code}`);
  const films = path.join(tmp, "films");
  return { tmp, ref: path.join(tmp, "tree"), probe: "off", ds: { seedDir: path.join(tmp, "seed"), library: { movies: films, shows: films }, sessions: [{ profileId: "p", sid: "s" }] } };
};

test("a private server that is killed while it starts is reported at once, not after minutes", { skip: process.platform === "win32" && "Windows knows no signals", timeout: 60000 }, async (t) => {
  const { tmp, ...opts } = tinyServer(t, 'process.kill(process.pid, "SIGKILL");');
  await assert.rejects(start({ ...opts, bootTimeoutMs: 40000 }), /exited \(SIGKILL\) before it was up/);
});

test("a private server whose port was taken before it could listen is started again on another", { timeout: 60000 }, async (t) => {
  const { tmp, ...opts } = tinyServer(t, `const serve = () => http.createServer((q, r) => r.end("me")).on("error", (e) => { console.error("[fatal] server failed to listen:", e.message); process.exit(1); }).listen(c.port, "127.0.0.1");
if (fs.existsSync(started)) serve();
else { fs.writeFileSync(started, ""); require("net").createServer().listen(c.port, "127.0.0.1", serve); }`);
  const srv = await start(opts);
  try { assert.equal(await (await fetch(srv.url)).text(), "me"); } finally { await srv.stop(); }
});

test("a lived-in household whose copying was stopped half way is not one to start from", { timeout: 60000 }, async (t) => {
  const { tmp, ...opts } = tinyServer(t, 'http.createServer((q, r) => r.end(fs.readFileSync("data/last.json"))).listen(c.port, "127.0.0.1");');
  const lived = `${opts.ds.seedDir}-lived`;
  process.env.EFF_LIVED = "1";
  t.after(() => { delete process.env.EFF_LIVED; });
  fs.mkdirSync(lived);
  fs.writeFileSync(path.join(lived, "first.json"), "{}");
  await assert.rejects(start(opts).then((srv) => srv.stop()), /lived\.js/);
  for (const f of ["last.json", ".dataset.json"]) fs.writeFileSync(path.join(lived, f), "{}");
  const srv = await start(opts);
  try {
    assert.equal(await (await fetch(srv.url)).text(), "{}");
    assert.equal(fs.existsSync(path.join(srv.root, "data", ".dataset.json")), false);
  } finally { await srv.stop(); }
});

test("the made-up household: nothing is left for a server to make, and it is never older than a day", { skip: !which("ffmpeg") && "ffmpeg is not here" }, (t) => {
  const work = workFolder(t);
  const build = (days) => said(execFileSync(process.execPath, household(work, days), { cwd: ROOT, encoding: "utf8", env: { ...process.env, EFF_WORK: work, NODE_TEST_CONTEXT: undefined } }));
  const read = (ds, f) => JSON.parse(fs.readFileSync(path.join(ds.seedDir, f), "utf8"));
  const today = build(0);
  const { analysisDue, cvDue, ANALYSIS_V } = require("../src/media/introdetect")._internals;
  const intro = Object.values(read(today, "intro-auto.json"));
  assert.equal(intro.length, 4);
  for (const e of intro) assert.deepEqual([e.v, analysisDue(e, e.mtime), cvDue(e, e.mtime)], [ANALYSIS_V, false, false], "an episode would be analysed again after every start");
  const { store, needsWork } = require("../src/media/subaudio")._internals;
  store.data = read(today, "sub-audiosync.json");
  const beside = Object.keys(store.data).map((k) => (k.startsWith("file:") ? { kind: "file", path: k.slice(5) } : { kind: "emb", video: k.slice(4, -2), index: 0 }));
  assert.equal(beside.length, 16, "nine files, and the own track of the seven videos they lie beside");
  for (const s of beside) assert.equal(needsWork(s, store.data[s.kind === "file" ? `file:${s.path}` : `emb:${s.video}#0`].video), false, "a subtitle would be laid beside the sound again after every start");
  store.data = {};
  const sublang = require("../src/media/sublang");
  sublang._internals.store.data = read(today, "sub-langs.json");
  const files = beside.filter((s) => s.kind === "file").map((s) => s.path);
  assert.deepEqual(files.filter((f) => !sublang.syncKnown(f, f.replace(/\.(English|Hebrew)\.srt$/, ".mkv"))), [], "nor beside the video's own track");
  sublang._internals.store.data = {};
  // the recommender has met every card already (one it has not changes its genres then, and Home with them)
  const titleindex = require("../src/media/recs/titleindex");
  titleindex._internals.useMemory(read(today, "cache/recs-titles.json"));
  const { movies, shows } = read(today, "cache/discover.json"), ids = Object.entries(read(today, "imdb-map.json"));
  const own = Object.entries(read(today, "online-metadata.json")).map(([k, x]) => ({ type: k.split("|")[0], title: x.matchedTitle, genres: x.genres, imdbId: ids.find(([n]) => n.startsWith(`${k}|`))[1].imdbId }));
  assert.equal(own.length, 7);
  assert.equal(titleindex.noteCards([...own, ...movies, ...shows]), 0, "two servers just started would not show the same Home");
  titleindex._internals.useMemory();
  const jobs = [...fs.readFileSync(path.join(ROOT, "server.js"), "utf8").matchAll(/daily\.register\("([^"]+)"/g)].map((x) => x[1]);
  assert.deepEqual(Object.keys(read(today, "daily.json")).sort(), jobs.sort());
  const daily = require("../src/lib/daily")._internals;
  daily.store.data = read(today, "daily.json");
  const tonight = Math.ceil(today.now / DAY) * DAY;
  for (const at of [today.now + 1000, tonight]) assert.deepEqual(jobs.filter((k) => daily.due(k, at)), [], "every daily job would run three minutes after a start");
  daily.store.data = {};
  assert.equal(build(0).seedDir, today.seedDir, "made once");
  const later = build(100);
  assert.ok(Object.values(read(later, "sessions.json")).every((s) => s.expiresAt > later.now), "a hundred days later nobody of the household is signed out");
  assert.ok(Object.values(read(later, "daily.json")).every((j) => later.now - j.at < DAY / 2), "and no daily job is due");
  assert.equal(fs.existsSync(today.seedDir), false, "the old one is gone");
});

test("two runs that find the household missing at the same moment both get a whole one", { skip: !which("ffmpeg") && "ffmpeg is not here" }, async (t) => {
  const work = workFolder(t);
  const killed = spawnSync(process.execPath, ["-e", ""]).pid; // (a run that was stopped while it made one)
  for (const n of [`library2-6-1x4.${killed}`, `blur2-1200-60x10.${killed}`]) { fs.mkdirSync(path.join(work, n)); fs.writeFileSync(path.join(work, n, "a"), "a"); }
  fs.writeFileSync(path.join(work, `${killed}-jit-sample.mkv`), "a");
  const busy = `blur2-1200-60x10.${process.pid}`;
  fs.mkdirSync(path.join(work, busy));
  const one = () => new Promise((ok) => { let out = ""; const c = spawn(process.execPath, household(work), { cwd: ROOT, env: { ...process.env, EFF_WORK: work, NODE_TEST_CONTEXT: undefined } }); c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { out += d; }); c.on("close", (code) => ok({ code, out })); });
  for (const r of await Promise.all([one(), one(), one()])) assert.equal(r.code, 0, r.out);
  assert.deepEqual(fs.readdirSync(work).filter((n) => /\.\d+$|^\d+-/.test(n)), [busy], "nothing half made is left, but what somebody is making now");
  const films = path.join(work, "library2-6-1x4", "movies");
  assert.equal(fs.readdirSync(films).length, 7);
  for (const d of fs.readdirSync(films)) assert.ok(fs.statSync(path.join(films, d, `${d}.mkv`)).size > 10000, d);
});

test("the measuring tool says so when the server refuses an address, and asks these two as the apps do", () => {
  const { routesFor, refused } = require("../tools/backend-perf/routes");
  const ds = { sessions: [{ profileId: "a" }, { profileId: "b" }], sample: { films: ["f"], episodes: ["e"], show: { id: "s", imdbId: "tt2000000" }, catalogue: Array.from({ length: 10 }, () => ({ type: "movie", imdbId: "tt1000000" })) } };
  const list = Object.fromEntries(routesFor({ ds, profile: (i) => ds.sessions[i].profileId }).map((r) => [r.name, typeof r.path === "function" ? r.path(3) : r.path]));
  assert.match(list.segments, /^\/api\/segments\?imdbId=tt\d{4,12}&season=\d+&episode=\d+$/, "without the number it is a 400 (routes/api.js)");
  assert.match(list["push pending"], /\?k=[0-9a-f]{64}$/, "without the key it is a 400 (routes/profiles.js)");
  assert.deepEqual(refused([{ name: "me", status: 200 }, { name: "tag", status: 304 }, { name: "x", status: 400 }, { name: "y", status: 0 }]), ["x (400)", "y (0)"]);
});
