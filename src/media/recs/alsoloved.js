// "People who loved this also loved …"
//
// data/alsoloved.bin says, for the 12,000 films people rate most,
// which films were loved by the same people, and what the public thinks of
// each. It is made by hand on a PC (tools/alsoloved/build.js) from the
// MovieLens 32M ratings — GroupLens Research, University of Minnesota
// (F. M. Harper and J. A. Konstan, "The MovieLens Datasets", ACM TiiS 5(4),
// 2015). It is not part of Aurora: no file = the recommender without it.
//
// What it does: rank.js has put every title in order. This looks at the films
// it knows among them and lets them change places WITH EACH OTHER, a famous
// film with a famous one, a little-known one with a little-known one. So the
// list keeps as many famous, little-known and new titles as it had, in the
// same places; a title the ratings have never heard of (a series, a film newer
// than the ratings) stays exactly where it was. Measured in tools/recs-eval/
// alsoloved.js; the numbers, and why not "critics who rate like you":
// docs/recommender.md.
const fs = require("fs");
const path = require("path");

// ---------- the file ----------
// "AURALSO1", a header length, a JSON header, then little-endian arrays:
//   films  Uint32[F]    IMDb numbers, most rated first
//   loud   Float32[F]   how much loving it says about somebody: the more
//                       people love a film, the less
//   near   Uint16[F*K]  each film's neighbours, closest first (0xffff = none)
//   sim    Uint8[F*K]   how close, 0..255
//   pub    Uint8[F]     what the public thinks of it, 0..255
const MAGIC = "AURALSO1";
const NONE = 0xffff;
const encode = ({ films, loud, near, sim, pub, meta }) => {
  const head = Buffer.from(JSON.stringify({ ...meta, films: films.length, near: near.length / films.length }));
  const pad = Buffer.alloc((4 - ((12 + head.length) % 4)) % 4, " ");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(head.length + pad.length);
  return Buffer.concat([Buffer.from(MAGIC, "latin1"), len, head, pad, ...[films, loud, near, sim, pub].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))]);
};
const decode = (buf) => {
  if (buf.length < 12 || buf.toString("latin1", 0, 8) !== MAGIC) throw new Error("not a file of Aurora's");
  const start = 12 + buf.readUInt32LE(8);
  const head = JSON.parse(buf.toString("utf8", 12, start));
  const { films: F, near: K } = head;
  if (buf.length !== start + F * (9 + 3 * K)) throw new Error("cut short");
  const bytes = new Uint8Array(buf.subarray(start)).buffer; // its own copy: aligned
  const films = new Uint32Array(bytes, 0, F);
  const at = new Map();
  for (let i = 0; i < F; i++) at.set(films[i], i);
  return {
    head, K, at, loud: new Float32Array(bytes, 4 * F, F), near: new Uint16Array(bytes, 8 * F, F * K),
    sim: new Uint8Array(bytes, F * (8 + 2 * K), F * K), pub: new Uint8Array(bytes, F * (8 + 3 * K), F),
  };
};

// The file in memory (3 MB), or null. Looked at again whenever the vectors
// are rebuilt and once a day (index.js); a new file is picked up, a deleted
// one lets go.
let held = null;
let stamp = "";
const fileOf = () => path.join(require("../../config").DATA_DIR, "alsoloved.bin");
const refresh = async (file = fileOf()) => {
  let now = "";
  try {
    const st = await fs.promises.stat(file);
    now = `${st.size}.${st.mtimeMs}`;
    if (now !== stamp) held = decode(await fs.promises.readFile(file));
  } catch (e) {
    if (e.code !== "ENOENT" && now !== stamp) console.warn(`[recs] alsoloved.bin is not usable, going on without it: ${e.message}`);
    held = null;
  }
  const changed = now !== stamp;
  stamp = now;
  return changed;
};

// ---------- the change of places ----------
const MIN_LOVED = 3; // fewer liked films than this in the file: nothing to go by
const W_LOVED = 2.5; // against 1 for the score rank.js gave
const W_PUBLIC = 0.5; // more of it shows everybody the same few films
const BANDS = 8; // of fame: the top 1/64 of the films, then twice as many each time

const scale = (a) => {
  let sum = 0;
  let sq = 0;
  for (const x of a) { sum += x; sq += x * x; }
  const mean = sum / a.length;
  const sd = Math.sqrt(Math.max(1e-12, sq / a.length - mean * mean));
  return a.map((x) => (x - mean) / sd);
};

const indexIn = (data, id) => data.at.get(Number(id.slice(2)));
const knows = (id, data = held) => !!data && indexIn(data, id) !== undefined;

// scored: rank.scoreAll's list, best first; model: person.buildModel's.
const reorder = (scored, model, data = held) => {
  if (!data) return scored;
  const { loud, near, sim, pub, K } = data;
  const indexOf = (id) => indexIn(data, id);

  // everything they liked speaks for its neighbours, what they did not against
  const voice = new Map();
  const loudest = new Map(); // film -> [how much, the liked title that said it]
  let liked = 0;
  let heard = 0;
  let all = 0;
  for (const a of [...model.pos, ...model.neg]) {
    all += Math.abs(a.eff);
    const f = indexOf(a.id);
    if (f === undefined) continue;
    heard += Math.abs(a.eff);
    if (a.eff > 0) liked++;
    for (let k = f * K; k < (f + 1) * K && near[k] !== NONE; k++) {
      const v = a.eff * loud[f] * sim[k];
      voice.set(near[k], (voice.get(near[k]) || 0) + v);
      if (v > ((loudest.get(near[k]) || [0])[0])) loudest.set(near[k], [v, a]);
    }
  }
  if (liked < MIN_LOVED) return scored;
  // Most of what is known of somebody may be series, which the file has never
  // heard of: it speaks only as loudly as its share of the evidence.
  const trust = heard / all;

  const known = [];
  for (const s of scored) {
    const f = indexOf(s.id);
    if (f !== undefined) known.push({ s, f });
  }
  if (known.length < 2) return scored;
  const own = scale(known.map((x) => x.s.score));
  const also = scale(known.map((x) => voice.get(x.f) || 0));
  const good = scale(known.map((x) => pub[x.f]));
  known.forEach((x, i) => {
    x.push = trust * W_LOVED * also[i];
    x.val = own[i] + x.push + trust * W_PUBLIC * good[i];
    x.own = own[i];
  });
  const bands = Array.from({ length: BANDS }, () => []);
  [...known].sort((a, b) => a.f - b.f).forEach((x, i) => {
    x.band = Math.min(BANDS - 1, Math.max(0, Math.floor(Math.log2((i * 64) / known.length)) + 1));
    bands[x.band].push(x);
  });
  for (const b of bands) b.sort((x, y) => x.val - y.val || (x.s.id < y.s.id ? 1 : -1)); // best last: pop()

  let k = 0;
  return scored.map((slot) => {
    if (k >= known.length || known[k].s !== slot) return slot;
    const x = bands[known[k++].band].pop();
    const top = loudest.get(x.f);
    // the reason is told only when it IS the reason
    const why = top && x.push > 1 && x.push > x.own ? `People who loved ${top[1].title} also loved this` : null;
    return { ...x.s, score: slot.score, ...(why ? { alsoLoved: why } : {}) };
  });
};

module.exports = { refresh, reorder, knows, ready: () => !!held, status: () => (held ? held.head : null), format: { encode, decode, NONE }, _internals: { MIN_LOVED, BANDS } };
