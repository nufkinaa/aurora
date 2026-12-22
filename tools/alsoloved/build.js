#!/usr/bin/env node
// Makes data/alsoloved.bin ("people who loved this also loved …") out of the
// MovieLens 32M ratings.
//
//   node tools/alsoloved/build.js <folder with ratings.csv and links.csv> [--out data/alsoloved.bin]
//
// Run by hand on a PC (about two minutes, 1.5 GB of memory), then copy the one
// file into the server's data folder. Delete it there to switch this off.
//
// The ratings are GroupLens Research's (University of Minnesota): no commercial
// use, passed on only under the same terms, credit required — F. M. Harper and
// J. A. Konstan, "The MovieLens Datasets: History and Context", ACM TiiS 5(4),
// 2015. Neither they nor the file made from them belong in the repository or
// in a release.
const fs = require("fs");
const path = require("path");
const { format } = require("../../src/media/recs/alsoloved");

// ratings.csv: userId,movieId,rating,timestamp — sorted by user. 877 MB of
// digits, so it is read byte by byte, no strings.
// -> one array each, `start[u]..start[u+1]` = one person's ratings
const readRatings = (file) => new Promise((resolve, reject) => {
  let cap = 33e6;
  let film = new Uint32Array(cap);
  let half = new Uint8Array(cap); // half stars, 1..10
  let ts = new Uint32Array(cap);
  const start = [];
  const row = [0, 0, 0, 0];
  let n = 0;
  let last = -1;
  let field = 0;
  let tenths = false;
  let header = true;
  const grown = (a) => { const b = new a.constructor(cap); b.set(a); return b; };
  fs.createReadStream(file, { highWaterMark: 1 << 20 }).on("error", reject).on("data", (buf) => {
    for (let i = 0; i < buf.length; i++) {
      const c = buf[i];
      if (header) header = c !== 10;
      else if (c >= 48 && c <= 57) {
        if (!tenths) row[field] = row[field] * 10 + c - 48;
        else if (c === 53) row[field] += 0.5; // .0 and .5 are the only ones
      } else if (c === 46) tenths = true;
      else if (c === 44) { field++; tenths = false; }
      else if (c === 10) {
        if (n >= cap) { cap = Math.ceil(cap * 1.3); film = grown(film); half = grown(half); ts = grown(ts); }
        if (row[0] !== last) { start.push(n); last = row[0]; }
        film[n] = row[1]; half[n] = row[2] * 2; ts[n++] = row[3];
        row.fill(0);
        field = 0;
        tenths = false;
      }
    }
  }).on("end", () => {
    start.push(n);
    resolve({ users: start.length - 1, start: Uint32Array.from(start), film: film.subarray(0, n), half: half.subarray(0, n), ts: ts.subarray(0, n) });
  });
});

// links.csv: movieId,imdbId,tmdbId
const readLinks = (file) => new Map(fs.readFileSync(file, "utf8").split("\n").slice(1).map((l) => l.split(",").map(Number)).filter(([m, imdb]) => m && imdb));

// Tried on 400 people (docs/recommender.md); 80 neighbours do as well as 100.
const FILMS = 12000; // most rated first
const MIN_RATINGS = 50;
const MIN_LOVED = 20;
const NEAR = 80;
const HOLD_BACK = 100; // a pair few people share proves little

// skip: people left out, before: only ratings older than this (the evaluation)
const make = ({ users, start, film, half, ts }, imdbOf, { skip = null, before = Infinity } = {}) => {
  const each = (fn) => {
    for (let u = 0; u < users; u++) {
      if (skip && skip[u]) continue;
      const mine = [];
      for (let k = start[u]; k < start[u + 1]; k++) if (ts[k] < before) mine.push(k);
      if (mine.length) fn(mine);
    }
  };
  let top = 0;
  for (const m of film) if (m > top) top = m;
  const rated = new Uint32Array(top + 1);
  let newest = 0;
  each((mine) => { for (const k of mine) { rated[film[k]]++; if (ts[k] > newest) newest = ts[k]; } });
  const chosen = [...imdbOf.keys()].filter((m) => rated[m] >= MIN_RATINGS).sort((a, b) => rated[b] - rated[a] || a - b).slice(0, FILMS);
  const F = chosen.length;
  const at = new Int32Array(top + 1).fill(-1);
  chosen.forEach((m, i) => { at[m] = i; });

  // What each person loved: 4 stars or more, and no less than their usual.
  // And the public's view of a film: where it sits on each rater's own scale.
  const loved = [];
  const lovers = Array.from({ length: F }, () => []);
  const sum = new Float64Array(F);
  const count = new Uint32Array(F);
  each((mine) => {
    const hist = new Float64Array(11);
    let total = 0;
    for (const k of mine) { hist[half[k]]++; total += half[k]; }
    const mean = total / mine.length;
    const where = new Float64Array(11);
    for (let v = 1, below = 0; v <= 10; below += hist[v++]) where[v] = (below + hist[v] / 2) / mine.length;
    const list = [];
    for (const k of mine) {
      const f = at[film[k]];
      if (f < 0) continue;
      sum[f] += where[half[k]];
      count[f]++;
      if (half[k] >= 8 && half[k] >= mean) list.push(f);
    }
    if (list.length < 2) return;
    for (const f of list) lovers[f].push(loved.length);
    loved.push(Uint16Array.from(list));
  });

  const near = new Uint16Array(F * NEAR).fill(format.NONE);
  const sim = new Uint8Array(F * NEAR);
  // somebody who loves everything links nothing: each person counts for
  // 1 / √(what they love)
  const worth = Float32Array.from(loved, (l) => 1 / Math.sqrt(l.length));
  const mass = Float64Array.from(lovers, (l) => l.reduce((n, u) => n + worth[u], 0));
  const size = (f) => Math.sqrt(mass[f] + HOLD_BACK);
  const together = new Float64Array(F);
  for (let f = 0; f < F; f++) {
    if (lovers[f].length < MIN_LOVED) continue;
    together.fill(0);
    for (const u of lovers[f]) for (const g of loved[u]) together[g] += worth[u];
    const best = [];
    for (let g = 0; g < F; g++) if (g !== f && together[g] && lovers[g].length >= MIN_LOVED) best.push([g, together[g] / size(f) / size(g)]);
    best.sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, NEAR).forEach(([g, s], i) => {
      near[f * NEAR + i] = g;
      sim[f * NEAR + i] = Math.max(1, Math.round(s * 255));
    });
  }
  return format.encode({
    films: Uint32Array.from(chosen, (m) => imdbOf.get(m)), near, sim,
    loud: Float32Array.from(mass, (m) => (m + HOLD_BACK) ** -0.2),
    pub: Uint8Array.from(sum, (s, f) => Math.round((255 * (s + 5)) / (count[f] + 10))),
    meta: { source: "MovieLens 32M (GroupLens Research, University of Minnesota)", until: new Date(newest * 1000).toISOString().slice(0, 10), people: loved.length },
  });
};

const main = async () => {
  const dir = process.argv[2];
  if (!dir || dir.startsWith("--")) throw new Error("Which folder holds ratings.csv and links.csv?");
  const i = process.argv.indexOf("--out");
  const out = path.resolve(i > 0 ? process.argv[i + 1] : path.join(__dirname, "..", "..", "data", "alsoloved.bin"));
  const buf = make(await readRatings(path.join(dir, "ratings.csv")), readLinks(path.join(dir, "links.csv")));
  fs.writeFileSync(`${out}.tmp`, buf);
  fs.renameSync(`${out}.tmp`, out);
  const { head } = format.decode(buf);
  console.log(`${out}: ${(buf.length / 1e6).toFixed(1)} MB, ${head.films} films, ${head.people} people, until ${head.until}`);
};
if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { readRatings, readLinks, make };
