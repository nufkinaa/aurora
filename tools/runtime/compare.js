// Two answers of two servers, laid side by side (answers.js asks; this only compares, and starts nothing).
//
// The same means the same bytes, except what no two servers can have in common:
//   - a time both read off the clock: the same when the two lie within two minutes of each other
//   - a name one server made up by chance (a port, a party's code, a session): `names` puts one word in
//     the place of each server's own
//   - what is drawn by lot, where that is known: LUCK for every answer, `luck` for one question's
// What else differs between two servers of the SAME version is chance too: `noiseOf` finds it, and
// `real` leaves it out. A value that became another kind of thing (a number a text, a list nothing)
// is reported even there.
"use strict";
const crypto = require("crypto");
const zlib = require("zlib");

const CLOCK_MS = 120000;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;
const HTTP_DATE = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d\d [A-Z][a-z]{2} \d{4} \d\d:\d\d:\d\d GMT$/;
const timeOf = (v) => {
  if (typeof v === "number") return v > 1.5e12 && v < 2.5e12 ? v : v > 1.5e9 && v < 2.5e9 ? v * 1000 : null;
  if (typeof v === "string" && (ISO.test(v) || HTTP_DATE.test(v))) return Date.parse(v);
  return null;
};
const TIMES = /(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z|(?<!\d)1[6-9]\d{11}(?!\d))/;
// (the tag of a file: its size and its date, both in hex, as Express and nginx write it)
const FILE_TAG = /^(W\/)?"([0-9a-f]+)-([0-9a-f]{11}(?:\.\d+)?)"$/;
const sameClock = (a, b) => {
  if (typeof a !== typeof b) return false;
  if (typeof a === "string" && FILE_TAG.test(a) && FILE_TAG.test(b)) {
    const [, w, size, at] = FILE_TAG.exec(a), [, w2, size2, at2] = FILE_TAG.exec(b);
    return w === w2 && size === size2 && Math.abs(parseInt(at, 16) - parseInt(at2, 16)) <= CLOCK_MS;
  }
  if (typeof a === "string" && timeOf(a) == null) {
    // a time inside a text: a cookie's stamp, a line of a page
    const A = a.split(TIMES), B = b.split(TIMES);
    return A.length > 1 && A.length === B.length && A.every((x, i) => x === B[i] || (i % 2 === 1 && sameClock(/^\d+$/.test(x) ? +x : x, /^\d+$/.test(B[i]) ? +B[i] : B[i])));
  }
  const x = timeOf(a), y = timeOf(b);
  return x != null && y != null && Math.abs(x - y) <= CLOCK_MS;
};
const kindOf = (v) => (v === null ? "null" : Array.isArray(v) ? "list" : typeof v);

// Every place where a and b differ: { at, kind: "value" | "type" | "gone" | "new" | "length" | "order", a, b }
// (EACH: so many of one kind at one place. Never a limit for the whole answer: a field that is chance in each of
// 1,200 films would use it up, and what changed behind it would pass for the same.)
const EACH = 40;
const diff = (a, b) => {
  const out = [], n = new Map();
  walk(a, b, "", (d) => { const k = `${d.kind} ${place(d.at)}`; n.set(k, (n.get(k) || 0) + 1); if (n.get(k) <= EACH) out.push(d); });
  return out;
};
const walk = (a, b, at, put) => {
  if (a === b || sameClock(a, b)) return;
  const ka = kindOf(a), kb = kindOf(b);
  if (ka !== kb) return put({ at, kind: "type", a, b });
  if (ka === "list") {
    if (a.length !== b.length) put({ at: `${at}.length`, kind: "length", a: a.length, b: b.length });
    for (let i = 0; i < Math.min(a.length, b.length); i++) walk(a[i], b[i], `${at}.${i}`, put);
    return;
  }
  if (ka === "object") {
    const A = Object.keys(a), B = Object.keys(b);
    for (const k of A) if (!Object.hasOwn(b, k)) put({ at: `${at}.${k}`, kind: "gone", a: a[k] });
    for (const k of B) if (!Object.hasOwn(a, k)) put({ at: `${at}.${k}`, kind: "new", b: b[k] });
    const both = A.filter((k) => Object.hasOwn(b, k));
    if (both.join("\n") !== B.filter((k) => Object.hasOwn(a, k)).join("\n")) put({ at, kind: "order", a: A.join(","), b: B.join(",") });
    // (which pictures have their placeholder yet is chance, LUCK below; that hardly any has one is not)
    if (at.endsWith("._blur") && Math.max(A.length, B.length) >= 10 && Math.min(A.length, B.length) * 2 < Math.max(A.length, B.length)) put({ at: `${at}.length`, kind: "length", a: A.length, b: B.length });
    for (const k of both) walk(a[k], b[k], `${at}.${k}`, put);
    return;
  }
  put({ at, kind: "value", a, b });
};

// A place in every element of a list is one place: .items.3.title -> .items.n.title. So is a picture's in
// `_blur` (lib/blurup.js: the placeholders that were ready by then, by address). A line of a page is not: one
// line that is chance says nothing about the others.
const place = (at) => at.replace(/(\._blur)\.(?!length$).*$/, "$1.<picture>").replace(/(?<!^\.body\.lines)\.\d+(?=\.|$)/g, ".n");
const noiseOf = (diffs, into = new Set()) => {
  for (const d of diffs) {
    into.add(`${d.kind} ${place(d.at)}`);
    // a list that is now longer, now shorter: nothing in it can be laid side by side
    if (d.kind === "length" || d.kind === "order") into.add(`under ${place(d.at).replace(/\.length$/, "")}`);
  }
  return into;
};
// How long a search took, and which pictures have their small placeholder already: a server makes those one
// after the other for minutes after its start (lib/blurup.js). Never the same twice, and not always caught by
// asking two old servers. Two servers that both have one must agree on it.
const LUCK = /^value \.body\.tookMs$|^(new|gone) .*\._blur\.<picture>$/;
const real = (diffs, noise, luck) => diffs.filter((d) => {
  const p = place(d.at);
  if (d.kind !== "type" && (LUCK.test(`${d.kind} ${p}`) || (luck && luck.test(p)))) return false;
  if (noise.has(`${d.kind} ${p}`)) return false;
  if (d.kind === "type") return true;
  for (let i = p.length; i > 0; i = p.lastIndexOf(".", i - 1)) if (noise.has(`under ${p.slice(0, i)}`)) return false;
  return !noise.has("under ");
});

// The names one server made up, each replaced by a word all servers share: `in` a text, or `of` a parsed answer.
// (Not in the text of a JSON answer: a port or a code of digits is a number there as well, somebody's file size,
// and with a word in its place the answer is no JSON any more.)
const names = () => {
  const m = new Map();
  return {
    set: (value, word) => { const v = String(value ?? ""); if (v.length >= 4) m.set(v, `<${word}>`); return value; },
    in: (text) => {
      let s = text;
      for (const [v, word] of [...m].sort((x, y) => y[0].length - x[0].length)) {
        if (!s.includes(v)) continue;
        s = s.replace(new RegExp(`(?<![A-Za-z0-9])${v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9])`, "g"), word);
      }
      return s;
    },
    of(v) {
      if (typeof v === "string") return this.in(v);
      if (Array.isArray(v)) return v.map((x) => this.of(x));
      return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [this.in(k), this.of(x)])) : v;
    },
    any: (text) => [...m.keys()].some((v) => text.includes(v)),
  };
};

// An answer as it is compared. raw: { status, error, headers: [name, value, …], body: Buffer, complete }
const sha1 = (b) => crypto.createHash("sha1").update(b).digest("hex");
const unpack = (body, enc) => (enc === "br" ? zlib.brotliDecompressSync(body) : enc === "gzip" ? zlib.gunzipSync(body) : enc === "deflate" ? zlib.inflateSync(body) : body);
const view = (raw, known = names(), { types = false } = {}) => {
  const headers = {};
  for (let i = 0; i < (raw.headers || []).length; i += 2) {
    const k = raw.headers[i], v = known.in(String(raw.headers[i + 1]));
    headers[k] = Object.hasOwn(headers, k) ? [].concat(headers[k], v) : v;
  }
  const of = (name) => { const k = Object.keys(headers).find((x) => x.toLowerCase() === name); return k ? headers[k] : undefined; };
  const drop = (name) => { for (const k of Object.keys(headers)) if (k.toLowerCase() === name) delete headers[k]; };
  const enc = of("content-encoding");
  const out = { status: raw.status, headers };
  if (raw.error) out.error = raw.error;
  if (raw.complete === false) out.complete = false;
  let body = raw.body || Buffer.alloc(0);
  if (enc) {
    drop("content-length");
    if (body.length) { try { body = unpack(body, enc); } catch (e) { out.error = `cannot be unpacked: ${e.message}`; } }
  }
  // (the bytes as they came, for the tag: of two bodies that differ in a time alone, the tags differ too)
  Object.defineProperty(out, "sum", { value: sha1(body) });
  drop("date");
  for (const k of Object.keys(headers)) if (k.toLowerCase() === "server-timing") headers[k] = String(headers[k]).replace(/;dur=[\d.]+/g, "");
  const type = String(of("content-type") || "");
  if (!body.length) out.body = null;
  else if (/json/.test(type)) {
    const text = body.toString("utf8");
    try {
      out.body = JSON.parse(text);
      if (JSON.stringify(out.body) !== text) out.spelling = "the JSON is not written the way JSON.stringify does";
      if (known.any(text)) out.body = known.of(out.body);
    } catch { out.body = { "not JSON": known.in(text).split("\n") }; }
    if (types) { out.body = shape(out.body); drop("content-length"); drop("etag"); }
  } else if (/^text\/|javascript|mpegurl|xml|svg/.test(type)) out.body = { lines: known.in(body.toString("utf8")).split("\n") };
  else out.body = types ? { bytes: body.length } : { bytes: body.length, sha1: out.sum };
  return out;
};
// (an answer full of measurements: only which fields it has and what kind of thing is in each)
const shape = (v) => (Array.isArray(v) ? (v.length ? [shape(v[0])] : []) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : kindOf(v));

// Both answers, compared. Where the bytes of the bodies differ, their tag and length only say so again.
const compare = (a, b) => diff(a, b).filter((d) => a.sum === b.sum || d.kind !== "value" || !/^\.headers\.(etag|content-length)$/i.test(d.at));

const short = (v) => { const s = v === undefined ? "nothing" : JSON.stringify(v); return s.length > 140 ? `${s.slice(0, 137)}…` : s; };
const say = (d) => {
  if (d.kind === "gone") return `${d.at}  is gone (was ${short(d.a)})`;
  if (d.kind === "new") return `${d.at}  is new: ${short(d.b)}`;
  if (d.kind === "order") return `${d.at || "."}  has its fields in another order: ${short(d.a)} -> ${short(d.b)}`;
  return `${d.at}  ${short(d.a)} -> ${short(d.b)}`;
};

module.exports = { CLOCK_MS, diff, compare, noiseOf, real, names, unpack, view, shape, place, say };
