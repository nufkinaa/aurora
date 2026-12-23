#!/usr/bin/env node
// The same questions to two versions of the server, and every answer compared byte for byte.
//
//   node tools/runtime/answers.js [--old <folder|commit>] [--new <folder|commit>]
//        --old   the version people have       default: the newest server-…-stable tag
//        --new   the version to be tried       default: this working tree
//        --old-node, --new-node <program>      what runs each: another Node, or Bun     default: this Node
//        --only  tv,child                      only questions whose name has one of these words
//        --films N --shows N --profiles N      a smaller household (dataset.js)
//        --control no                          without the third server (below): quicker, less sure
//        --out   <file>                        everything that differs, as JSON
//        --routes                              also print the routes no question reaches
//        --list                                print the questions and stop
//
//   ends with 0: no difference; 1: differences; 2: it could not be tried, or a question could not be compared
//
// Three private servers stand on this machine for some minutes (tools/backend-perf/instance.js: a made-up
// household, no internet, their own folders): the old version, the new one, and the old one ONCE MORE.
// What the two old ones answer differently is chance, not the change, and is left out. Every question
// goes to all three at the same moment, one question after the other (questions.js), so that a read
// that follows a write reads the same history in each. A reading that differs is asked again, a few
// times: a server that had not finished something is not a difference, but it is said.
//
// What counts as the same, and what does not: compare.js.
"use strict";
const fs = require("fs");
const net = require("net");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { compare, noiseOf, real, names, unpack, view, say, place } = require("./compare");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

// One server, as the questions see it: its address, what they learnt from it, how each app speaks to it.
//   srv { url, port, root?, adminPassword?, session(i) -> { "X-Session" }, profile(i), log?(), patience? (ms for an upgrade) }
const client = (srv, label) => {
  const known = names();
  known.set(`127.0.0.1:${srv.port}`, "host");
  known.set(`localhost:${srv.port}`, "host");
  known.set(srv.port, "port");
  if (srv.adminPassword) known.set(srv.adminPassword, "admin password");
  if (srv.root) for (const r of [srv.root, srv.root.replace(/\\/g, "/"), srv.root.replace(/\\/g, "\\\\")]) known.set(r, "home");
  const agent = new http.Agent({ keepAlive: true, maxSockets: 4 });
  const m = {
    v: {}, url: srv.url, adminPassword: srv.adminPassword || "",
    name: known.set,
    header: (a, name) => { for (let i = 0; i < a.headers.length; i += 2) if (a.headers[i].toLowerCase() === name) return a.headers[i + 1]; return null; },
  };
  const as = (q, method = "GET") => {
    const app = q.app || "web";
    const h = {};
    if (q.who === "admin") h["X-Admin-Password"] = srv.adminPassword;
    const sid = typeof q.who === "number" ? srv.session(q.who)["X-Session"] : null;
    if (app === "none") return h;
    if (app === "web") {
      h["User-Agent"] = UA;
      h["Accept-Encoding"] = "gzip, deflate, br, zstd";
      if (sid) h.Cookie = `aurora_session=${sid}`;
    } else {
      h["User-Agent"] = "okhttp/4.12.0";
      h["Accept-Encoding"] = "gzip";
      if (sid) h["X-Session"] = sid;
      if (app !== "old") h["X-Aurora-App"] = app;
      if (app !== "old" && typeof q.who === "number") h["X-Profile"] = srv.profile(q.who);
    }
    if (method === "GET" && app !== "old") h["X-Blur"] = "1";
    return h;
  };
  const of = (x) => (typeof x === "function" ? x(m) : x);
  const ask = (q, more = {}) => new Promise((done) => {
    let p, b, h;
    try { p = of(q.p); b = of(q.b); h = { ...as(q, q.m), ...of(q.h), ...more }; } catch (e) { return done({ status: 0, error: `this question needs an answer it did not get: ${e.message}`, headers: [], body: Buffer.alloc(0) }); }
    if (b !== undefined && typeof b !== "string" && !Buffer.isBuffer(b)) { b = JSON.stringify(b); h["Content-Type"] ||= "application/json"; }
    if (b !== undefined) h["Content-Length"] = Buffer.byteLength(b);
    const fail = (e) => done({ status: 0, error: e.code || e.message, headers: [], body: Buffer.alloc(0) });
    let r;
    // (the path as it is written: a URL object would tidy "/..%2f" before the server sees it)
    try { r = http.request({ host: "127.0.0.1", port: srv.port, path: p, method: q.m || "GET", agent, headers: h }); } catch (e) { return fail(e); }
    r.on("response", (s) => {
      const parts = []; let n = 0;
      const end = (extra) => done({ status: s.statusCode, headers: s.rawHeaders, body: Buffer.concat(parts), ...extra });
      s.on("data", (d) => { parts.push(d); n += d.length; if (q.cut && n >= q.cut) { const all = Buffer.concat(parts).subarray(0, q.cut); s.removeAllListeners("end"); s.destroy(); done({ status: s.statusCode, headers: s.rawHeaders, body: all, whole: false }); } });
      s.on("end", () => end({ complete: s.complete }));
      s.on("error", (e) => end({ error: e.code || e.message, complete: false }));
    });
    r.on("error", fail);
    r.setTimeout(q.timeout || 120000, () => r.destroy(Object.assign(new Error("late"), { code: "no answer in two minutes" })));
    r.end(b);
  });

  // Bytes on a bare line, for what an HTTP library would not send. All that comes back until it is quiet.
  const bare = (text) => new Promise((done) => {
    let got = "", timer;
    const c = net.connect(srv.port, "127.0.0.1", () => c.write(text));
    const end = (how) => { clearTimeout(timer); c.destroy(); done({ got, how }); };
    const again = () => { clearTimeout(timer); timer = setTimeout(end, 1500, "left open"); };
    again();
    c.on("data", (d) => { got += d.toString("latin1"); again(); });
    c.on("end", () => end("closed"));
    c.on("error", (e) => end(e.code));
  });

  // A conversation over the socket. steps: { on, open: { who, app } } | { on, say, learn } | { ask: question }.
  // What comes back is kept per step, by socket and kind; these come when they come, in no step of ours:
  const ASIDE = new Set(["library_updated", "home_moved"]);
  const converse = async (steps) => {
    const WebSocket = require("ws");
    const sockets = {}, said = [], closed = {}, aside = new Set();
    let now = [], last = 0;
    const quiet = async () => { const end = Date.now() + 2500; last = Date.now(); while (Date.now() < end && Date.now() - last < 250) await sleep(20); };
    for (const st of steps) {
      now = [];
      if (st.open) {
        const ws = new WebSocket(srv.url.replace(/^http/, "ws"), { headers: as(st.open, "socket"), handshakeTimeout: srv.patience || 10000 });
        sockets[st.on] = ws;
        ws.on("message", (d) => { last = Date.now(); const text = String(d); let type = "?"; try { type = JSON.parse(text).type; } catch {} if (ASIDE.has(type)) aside.add(type); else now.push({ on: st.on, type, text }); });
        ws.on("close", (code, why) => { last = Date.now(); closed[st.on] = `${code} ${why}`; });
        await new Promise((ok) => { ws.on("open", ok); ws.on("error", (e) => { closed[st.on] ||= e.message; ok(); }); });
      } else if (st.ask) {
        const a = await ask(st.ask);
        now.push({ on: "asked", type: String(a.status), text: a.body.toString("utf8") });
      } else {
        const x = of(st.say), ws = sockets[st.on];
        if (ws && ws.readyState === 1) ws.send(typeof x === "string" ? x : JSON.stringify(x));
      }
      await quiet();
      if (st.learn) { try { st.learn(now.map((x) => { try { return JSON.parse(x.text); } catch { return {}; } }), m); } catch {} } // (it said nothing of the kind: a difference, not the end of the asking)
      said.push(now);
    }
    const left = { ...closed };
    for (const [k, ws] of Object.entries(sockets)) { left[k] ||= "open"; ws.terminate(); }
    const parse = (text) => { try { return known.of(JSON.parse(text)); } catch { return known.in(text); } };
    return { status: 0, headers: {}, body: { steps: said.map((list) => Object.groupBy(list, (x) => `${x.on} ${x.type}`)).map((g) => Object.fromEntries(Object.keys(g).sort().map((k) => [k, g[k].map((x) => parse(x.text))]))), left } };
  };

  return {
    srv, label, m, known, ask,
    async answer(q) {
      if (q.talk) return { seen: await converse(q.talk) };
      if (q.raw) { const r = await bare(q.raw); return { seen: { status: 0, headers: {}, body: { lines: known.in(r.got).split(/\r?\n/).filter((l) => !/^date:/i.test(l)).map((l) => l.replace(/;dur=[\d.]+/g, "")), how: r.how } } }; }
      const raw = await ask(q);
      if (q.learn) {
        let body = raw.body, j = null;
        try { body = unpack(body, m.header(raw, "content-encoding")); } catch {}
        try { j = JSON.parse(body); } catch {}
        try { q.learn(j, m, { ...raw, body }); } catch {}
      }
      return { seen: view(raw, known, { types: !!q.types }), raw };
    },
    close: () => agent.destroy(),
  };
};

// ---------------------------------------------------------------- the asking
const isRead = (q) => !!(q.talk || q.raw || !q.m || q.m === "GET" || q.m === "HEAD");
// --only: the questions with one of these words in their names, and with them those that leave something for them
const choose = (questions, only) => {
  if (!only) return questions;
  const words = only.toLowerCase().split(",").filter(Boolean);
  const asked = new Set(questions.filter((q) => words.some((w) => q.name.toLowerCase().includes(w))));
  if (!asked.size) throw new Error(`no question has "${only}" in its name (--list prints them)`);
  const groups = new Set([...asked].map((q) => q.group)), needed = new Set([...asked].map((q) => q.needs));
  return questions.filter((q) => asked.has(q) || needed.has(q.name) || (groups.has(q.group) && (q.learn || !isRead(q))));
};
const WAITS = [400, 1500, 4000];
// (two old servers gave answers that have nothing in common: whatever the new one says would pass for chance)
const blind = (noise) => [".status", ".error", ".body.sha1", ".body"].some((p) => noise.has(`value ${p}`) || noise.has(`type ${p}`)) || noise.has("under .body") || noise.has("under ");
// -> { of, same, chance, late, unknown, different: [{ name, group, diffs, held }], asked: [[method, path]] }
const run = async ({ before, after, control, questions, onDiff = () => {}, onStep = () => {}, waits = WAITS }) => {
  const all = [before, after, control].filter(Boolean);
  const out = { of: questions.length, same: 0, chance: [], late: [], unknown: [], different: [], asked: [], stopped: null };
  for (const [i, q] of questions.entries()) {
    onStep(i, q);
    if (q.wait) await sleep(q.wait);
    const noise = new Set();
    let left = [], round = 0, seen, dark = false;
    for (; ; round++) {
      seen = await Promise.all(all.map((c) => c.answer(q)));
      const chance = control ? noiseOf(compare(seen[0].seen, seen[2].seen)) : noise;
      dark = blind(chance); // (asked again: one of the old ones may only have been slow)
      if (!dark) for (const x of chance) noise.add(x);
      left = dark ? [] : real(compare(seen[0].seen, seen[1].seen), noise, q.luck);
      if ((!left.length && !dark) || !isRead(q) || round >= waits.length) break;
      await sleep(waits[round]);
    }
    for (const x of [q, ...(q.talk || []).map((st) => st.ask).filter(Boolean)]) if (x.p) { try { out.asked.push([x.m || "GET", typeof x.p === "string" ? x.p : x.p(before.m)]); } catch {} }
    if (left.length) {
      // an app that holds the old answer asks "is it still this one?" with the old tag
      let held = false;
      const tag = seen[0].raw && isRead(q) && left.some((d) => d.at.startsWith(".body")) && before.m.header(seen[0].raw, "etag");
      if (tag) held = (await after.ask(q, { "If-None-Match": tag })).status === 304;
      const d = { name: q.name, group: q.group, address: out.asked.length && !q.talk && !q.raw ? out.asked[out.asked.length - 1].join(" ") : null, diffs: left, held };
      out.different.push(d);
      onDiff(d);
    } else {
      if (dark) out.unknown.push(q.name);
      else if (round) out.late.push(q.name);
      else if (compare(seen[0].seen, seen[1].seen).length) out.chance.push({ name: q.name, places: [...new Set([...noise].filter((x) => !x.startsWith("under ")).concat(compare(seen[0].seen, seen[1].seen).map((d) => `${d.kind} ${place(d.at)}`)))] });
      else out.same++;
    }
    const dead = all.find((c) => c.srv.dead && c.srv.dead());
    if (dead) { out.stopped = { label: dead.label, at: q.name, log: dead.srv.log().slice(-12) }; out.of = i + 1; break; }
  }
  return out;
};

// ---------------------------------------------------------------- the routes of a version, read from its code
const routesOf = (root, main = "server.js") => {
  const out = [];
  const read = (file, object) => {
    const text = fs.readFileSync(file, "utf8");
    const base = Object.fromEntries([...text.matchAll(/^const ([A-Z]+) = "(\/[^"]+)";/gm)].map((x) => [x[1], x[2]]));
    for (const x of text.matchAll(new RegExp(`\\b${object}\\.(get|post|put|patch|delete)\\(\\s*(["\`])([^"\`]+)\\2`, "g"))) out.push(`${x[1].toUpperCase()} ${x[3].replace(/\$\{([A-Z]+)\}/g, (_, k) => base[k] || "")}`);
  };
  read(path.join(root, main), "app");
  const dir = path.join(root, "src", "routes");
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }) : []) if (/\.js$/.test(String(f))) read(path.join(dir, String(f)), "router");
  return [...new Set(out)].filter((r) => r.includes(" /")).sort();
};
const reached = (routes, asked) => {
  const paths = asked.map(([m, p]) => [m === "HEAD" ? "GET" : m, String(p).split("?")[0]]);
  // (as Express does: a route with no name in it is asked before one that has some)
  const plain = new Set(routes);
  return new Set(routes.filter((r) => {
    const [m, p] = r.split(" ");
    if (!/[:*]/.test(p)) return paths.some(([a, b]) => a === m && b === p);
    const re = new RegExp(`^${p.replace(/[.+()[\]]/g, "\\$&").replace(/:\w+/g, "[^/]+").replace(/\*/g, ".*")}$`);
    return paths.some(([a, b]) => a === m && !plain.has(`${a} ${b}`) && re.test(b));
  }));
};

// ---------------------------------------------------------------- when everything a server builds after its start is built
const READY = ["/api/library", "home", "/api/search?v=2&q=silent", "/api/catalog?type=movie&category=trending&page=0", "popular"];
const settle = async (c, { ms = 420000, least = 45000, every = 3000, calm = 4 } = {}) => {
  const began = Date.now();
  let was = "", still = 0;
  for (;;) {
    const parts = [];
    for (const p of READY) {
      // (as an old app: without the pictures' placeholders, which go on being made for a while)
      const a = await c.ask({ p: p.startsWith("/") ? p : `/api/${p}?profile=${c.srv.profile(0)}`, who: 0, app: "old", h: { "Accept-Encoding": "identity" } });
      parts.push(`${a.status} ${crypto.createHash("sha1").update(a.body.toString("utf8").replace(/"tookMs":[\d.]+/, "")).digest("hex")}`);
    }
    const is = parts.join("\n");
    still = is === was ? still + 1 : 0;
    was = is;
    if (still >= calm && Date.now() - began >= least) return true;
    if (Date.now() - began > ms || (c.srv.dead && c.srv.dead())) return false;
    await sleep(every);
  }
};

module.exports = { client, run, choose, routesOf, reached, settle };

// ---------------------------------------------------------------- by hand
const main = async () => {
  const { start } = require("../backend-perf/instance");
  const dataset = require("../backend-perf/dataset");
  const { arg, REPO } = require("../backend-perf/lib");
  const said = (name) => { const v = arg(name); return v === true || v === undefined ? null : String(v); };
  const git = (...a) => execFileSync("git", ["-C", REPO, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const version = (which) => {
    if (which === null) return { say: "this working tree", at: {} };
    if (fs.existsSync(path.join(which, "server.js"))) return { say: path.resolve(which), at: { ref: which } };
    try { return { say: `${which} (${git("rev-parse", "--short", `${which}^{commit}`)})`, at: { ref: git("rev-parse", `${which}^{commit}`) } }; } catch { throw new Error(`"${which}" is neither a folder with Aurora in it nor a commit`); }
  };
  let old = said("old");
  if (old === null) { try { old = git("describe", "--tags", "--abbrev=0", "--match", "server-*-stable"); } catch { throw new Error("no server-…-stable tag here: say --old <folder|commit>"); } }
  const A = version(old), B = version(said("new"));
  const oldNode = said("old-node") || process.execPath, newNode = said("new-node") || process.execPath;
  const build = said("films") || said("shows") || said("profiles") ? { films: said("films") ?? undefined, shows: said("shows") ?? undefined, profiles: said("profiles") ?? undefined } : {};
  const ds = dataset.build(build);
  if (ds.sessions.length < 5) throw new Error("the questions need five profiles or more");
  const questions = choose(require("./questions")(ds), said("only"));
  if (arg("list")) { for (const q of questions) console.log(`${q.name}${typeof q.p === "string" ? `   ${q.m || "GET"} ${q.p}` : ""}`); return 0; }
  const nodeOf = (p) => { try { return execFileSync(p, ["--version"], { encoding: "utf8" }).trim(); } catch (e) { throw new Error(`${p} does not run: ${e.message}`); } };
  console.log(`old   ${A.say}, ${nodeOf(oldNode)}\nnew   ${B.say}, ${nodeOf(newNode)}`);

  const began = Date.now();
  const servers = [];
  const up = async (label, at, runtime) => {
    const srv = await start({ ds, ...at, runtime, probe: "off", sameTimes: true, bootTimeoutMs: 280000, config: { scanIntervalMinutes: 1440 }, env: { AURORA_MEASURE: "0" } });
    servers.push(srv);
    const dead = () => srv.log().some((l) => l.startsWith("[eff] THE SERVER EXITED BY ITSELF"));
    return client(Object.assign(srv, { dead }), label);
  };
  try {
    // (one after the other: three starts at once are slower than three starts, on a small machine)
    const before = await up("old", A.at, oldNode);
    let after;
    try { after = await up("new", B.at, newNode); } catch (e) { console.log(`\nthe new version does not come up:\n${e.message}`); return 1; }
    const control = arg("control") === "no" ? null : await up("old once more", A.at, oldNode);
    const R = [before, after].map((c) => routesOf(c.srv.root, "ui-instance.js"));
    const gone = R[0].filter((r) => !R[1].includes(r)), fresh = R[1].filter((r) => !R[0].includes(r));
    if (gone.length) console.log(`\nroutes that are gone (an app may still ask):\n  ${gone.join("\n  ")}`);
    if (fresh.length) console.log(`\nroutes that are new:\n  ${fresh.join("\n  ")}`);
    await Promise.all([before, after, control].filter(Boolean).map((c) => settle(c).then((ok) => ok || console.log(`(${c.label}: its Home, library and search had not come to rest after seven minutes)`))));
    console.log(`\n${servers.length} servers, ready after ${Math.round((Date.now() - began) / 1000)} s; ${questions.length} questions`);
    // (refusals are the same in every version, and would pass for "no difference")
    const mine = await before.ask({ p: `/api/profiles/${before.srv.profile(0)}/state`, who: 0, app: "old" });
    if (mine.status !== 200) throw new Error(`the old version does not take the household's sign-in (${mine.status || mine.error}): there is nothing to compare`);

    const t0 = Date.now();
    const res = await run({ before, after, control, questions, onDiff: (d) => {
      console.log(`\nDIFFERENT  ${d.name}${d.address ? `   ${d.address.slice(0, 200)}` : ""}`);
      for (const x of d.diffs.slice(0, 8)) console.log(`    ${say(x)}`);
      if (d.diffs.length > 8) console.log(`    … and ${d.diffs.length - 8} more places`);
      if (d.held) console.log("    AN APP THAT HOLDS THE OLD ANSWER NEVER SEES THIS ONE: the new server says 304 to the old tag");
    } });
    const kinds = new Map(); // the same change, seen through many questions, is one change
    for (const d of res.different) { const k = d.diffs.map((x) => `${x.kind} ${place(x.at)}`).filter((x, i, a) => a.indexOf(x) === i).slice(0, 6).join("; "); kinds.set(k, [...(kinds.get(k) || []), d.name]); }
    if (res.different.length > 1) { console.log(`\n${kinds.size} kinds of difference:`); for (const [k, n] of kinds) console.log(`  ${n.length} x  ${k}\n        ${n.slice(0, 5).join(" | ")}${n.length > 5 ? ` | … ${n.length - 5} more` : ""}`); }
    if (res.chance.length) console.log(`\nleft out as chance, because two old servers differ there too:\n${res.chance.map((c) => `  ${c.name}: ${c.places.slice(0, 6).join("; ")}${c.places.length > 6 ? "; …" : ""}`).join("\n")}`);
    if (res.late.length) console.log(`\nthe same only when asked again:\n  ${res.late.join("\n  ")}`);
    if (res.unknown.length) console.log(`\nCANNOT BE COMPARED, two old servers never give the same answer:\n  ${res.unknown.join("\n  ")}`);
    // what the new server's log complains of and the old one's does not
    const BAD = /\b(TypeError|ReferenceError|RangeError|SyntaxError|ERR_[A-Z_]+|SQLITE_[A-Z]+|Unhandled|uncaught|DeprecationWarning|ExperimentalWarning)\b/i;
    const flat = (l) => l.replace(/\d+/g, "#");
    const oldLog = new Set(before.srv.log().filter((l) => BAD.test(l)).map(flat));
    const bad = [...new Map(after.srv.log().filter((l) => BAD.test(l) && !oldLog.has(flat(l))).map((l) => [flat(l), l])).values()];
    if (bad.length) console.log(`\nonly in the new server's log:\n  ${bad.slice(0, 20).map((l) => l.slice(0, 300)).join("\n  ")}`);
    const got = reached(R[1], res.asked), not = R[1].filter((r) => !got.has(r));
    if (arg("routes")) console.log(`\nroutes no question reached:\n  ${not.join("\n  ")}`);
    if (res.stopped) console.log(`\nTHE SERVER "${res.stopped.label}" STOPPED at "${res.stopped.at}":\n  ${res.stopped.log.join("\n  ")}`);
    console.log(`\n${res.of} questions in ${Math.round((Date.now() - t0) / 1000)} s: ${res.same} the same in every byte, ${res.chance.length} but for chance, ${res.late.length} when asked again, ${res.unknown.length} not comparable, ${res.different.length} DIFFERENT. ${got.size} of ${R[1].length} routes reached.`);
    if (said("out")) fs.writeFileSync(said("out"), JSON.stringify({ at: new Date().toISOString(), old: A.say, new: B.say, oldNode, newNode, routesGone: gone, routesNew: fresh, notReached: not, log: bad, ...res }, null, 1));
    if (res.stopped && res.stopped.label !== "new") return 2;
    return res.different.length || gone.length || res.stopped ? 1 : res.unknown.length ? 2 : 0;
  } finally { for (const s of servers) await s.stop(); }
};
if (require.main === module) main().then((c) => process.exit(c), (e) => { console.error(e.message); process.exit(2); });
