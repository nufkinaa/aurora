#!/usr/bin/env node
// Is "people who loved this also loved …" (src/media/recs/alsoloved.js) better
// than the recommender without it? Asked of people whose answers are known:
// MovieLens raters who are left out of the file, play a new Aurora profile
// that has watched a few films, and get the list Aurora would give them. What
// they loved among the rest is the right answer.
//
//   node tools/recs-eval/alsoloved.js <folder with ratings.csv and links.csv>
//        [--index data/cache/recs-titles.json] [--people 2000] [--films 3,5,10,20,40]
//        [--as history,stars] [--when any|next|old] [--set test|tune]
//        [--from 2000]   test on people no earlier run has looked at
//
// --when   any   the shown films are any of theirs
//          next  shown: the last ones before 12 Oct 2022; answer: the year after
//          old   the same, with a file that ends 3 years 2 months earlier (as
//                old as the MovieLens file is at the end of 2026)
//
// Being famous is not being right: most films anybody rated are famous ones,
// so a list of blockbusters would win any plain count. The change under test
// keeps the number of famous and little-known films of the list it re-orders
// (alsoloved.js), and "order" below does not depend on fame at all.
//
//   ndcg    loved films among the first 16, the higher the better placed
//   order   of a loved and a disliked film they rated: how often loved is first
//   bad     of the first 16 they had an opinion on: 2 stars or less
//   spread  how many different films all the lists together show
//   row     ndcg of the Home row as shown (varied and balanced by rank.rerank)
//   others  series and films newer than the ratings in the Home row, of 16
// Needs 2 GB of memory; about a minute to read, then 50 ms a person and case.
const fs = require("fs");
const path = require("path");
const build = require("../alsoloved/build");
const also = require("../../src/media/recs/alsoloved");
const features = require("../../src/media/recs/features");
const person = require("../../src/media/recs/person");
const rank = require("../../src/media/recs/rank");

const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : dflt; };
const DAY = 86400000;
const at = (day) => Date.parse(day) / 1000;
const WHEN = { any: {}, next: { until: at("2022-10-12"), then: at("2022-10-12") }, old: { until: at("2019-08-02"), then: at("2022-10-12") } };

const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const shuffled = (list, seed) => {
  const r = random(seed);
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
const mean = (a) => a.reduce((n, x) => n + x, 0) / (a.length || 1);
// the 95% range of the gain: people drawn again and again from the same people
const range = (after, before) => {
  const r = random(9);
  const out = [];
  for (let k = 0; k < 1000; k++) {
    let x = 0;
    let y = 0;
    for (let i = 0; i < after.length; i++) { const j = Math.floor(r() * after.length); x += after[j]; y += before[j]; }
    out.push((x / y - 1) * 100);
  }
  out.sort((a, b) => a - b);
  return [out[25], out[974]];
};

const main = async () => {
  const dir = process.argv[2];
  const index = Object.values(JSON.parse(fs.readFileSync(arg("index", path.join(__dirname, "..", "..", "data", "cache", "recs-titles.json")), "utf8")).titles);
  const when = WHEN[arg("when", "any")];
  const stats = features.buildStats(index.filter((r) => !r.lite));
  const cands = index.filter((r) => r.poster && !r.lite && (r.vc || 0) >= 25).map((rec) => ({ id: rec.id, rec, v: features.vectorOf(rec, stats) }));
  const byId = new Map(cands.map((c) => [c.id, c]));
  const byNum = new Map(cands.filter((c) => c.rec.k !== "tv").map((c) => [Number(c.id.slice(2)), c.id]));

  const data = await build.readRatings(path.join(dir, "ratings.csv"));
  const imdbOf = build.readLinks(path.join(dir, "links.csv"));
  const titleOf = new Map([...imdbOf].filter(([, n]) => byNum.has(n)).map(([m, n]) => [m, byNum.get(n)]));

  // the people: enough films Aurora knows, enough of them loved
  const personOf = (u) => {
    const rows = [];
    let sum = 0;
    for (let k = data.start[u]; k < data.start[u + 1]; k++) {
      sum += data.half[k];
      const id = titleOf.get(data.film[k]);
      if (id) rows.push([id, data.half[k] / 2, data.ts[k]]);
    }
    return { u, rows, usual: sum / 2 / (data.start[u + 1] - data.start[u]) };
  };
  const all = [];
  for (let u = 0; u < data.users; u++) {
    const { rows, usual } = personOf(u);
    const answers = when.then ? rows.filter((r) => r[2] >= when.then) : rows;
    const loved = answers.filter((r) => r[1] >= 4 && r[1] >= usual).length;
    if (when.then ? rows.length - answers.length >= 10 && loved >= 3 : rows.length >= 40 && loved >= 15) all.push(u);
  }
  const TUNE = 400; // settings were chosen on these, never on the others
  const from = TUNE + Number(arg("from", 0));
  const held = shuffled(all, 42).slice(0, from + Number(arg("people", 2000)));
  const people = (arg("set", "test") === "tune" ? held.slice(0, TUNE) : held.slice(from)).map(personOf);
  const skip = new Uint8Array(data.users);
  for (const u of held) skip[u] = 1;
  const buf = build.make(data, imdbOf, { skip, before: when.until || Infinity });
  data.film = data.half = data.ts = null;
  const file = also.format.decode(buf);
  const known = (id) => also.knows(id, file);
  console.log(`${people.length} of ${all.length} people; ${cands.length} titles, ${cands.filter((c) => known(c.id)).length} of them in the file (${(buf.length / 1e6).toFixed(1)} MB, until ${file.head.until})\n`);

  const now = (when.then || at("2023-10-13")) * 1000;
  for (const as of arg("as", "history,stars").split(",")) {
    for (const n of arg("films", "3,5,10,20,40").split(",").map(Number)) {
      const sides = [0, 1].map(() => ({ ndcg: [], order: [], bad: 0, rated: 0, spread: new Set(), row: [], others: 0, ms: 0 }));
      for (const p of people) {
        let shown;
        let hidden;
        if (when.then) {
          const past = p.rows.filter((r) => r[2] < when.then).sort((a, b) => a[2] - b[2] || (a[0] < b[0] ? -1 : 1));
          if (past.length < n) continue;
          [shown, hidden] = [past.slice(-n), p.rows.filter((r) => r[2] >= when.then)];
        } else {
          const o = shuffled([...p.rows].sort((a, b) => (a[0] < b[0] ? -1 : 1)), p.u * 31 + 7);
          if (o.length < n + 15) continue;
          [shown, hidden] = [o.slice(0, n), o.slice(n)];
        }
        const loved = new Set(hidden.filter((r) => r[1] >= 4 && r[1] >= p.usual).map((r) => r[0]));
        if (loved.size < 3) continue;
        const opinion = new Map(hidden);
        // the profile: watched to the end, or walked out of (the worse, the likelier)
        const r = random(p.u);
        const state = { titles: {}, ratings: {} };
        shown.forEach(([id, stars], i) => {
          const left = as === "history" && r() < (stars >= 3.5 ? 0 : stars >= 3 ? 0.1 : stars >= 2 ? 0.3 : 0.6);
          state.titles[id] = { position: left ? 600 : 6000, duration: 6000, finished: !left, updatedAt: now - ((n - i) * Math.min(9, 150 / n) + 4) * DAY };
          if (as === "stars") state.ratings[id] = Math.max(1, Math.round(stars));
        });
        const events = person.collectEvents(state, { now });
        const model = person.buildModel(events, { vectorFor: (id) => (byId.get(id) || {}).v || null, titleFor: (id) => byId.get(id).rec.title, now });
        const before = rank.scoreAll(model, cands.filter((c) => !events.seen.has(c.id)), { seed: `eval${p.u}` });
        const t0 = process.hrtime.bigint();
        const after = also.reorder(before, model, file);
        sides[1].ms += Number(process.hrtime.bigint() - t0) / 1e6;
        [before, after].forEach((list, k) => {
          const s = sides[k];
          const films = list.filter((x) => known(x.id));
          const ndcg = (ids) => {
            let got = 0;
            let best = 0;
            ids.slice(0, 16).forEach((id, i) => { if (loved.has(id)) got += 1 / Math.log2(i + 2); });
            for (let i = 0; i < Math.min(16, loved.size); i++) best += 1 / Math.log2(i + 2);
            return got / best;
          };
          s.ndcg.push(ndcg(films.map((x) => x.id)));
          for (const x of films.slice(0, 16)) {
            s.spread.add(x.id);
            if (!opinion.has(x.id)) continue;
            s.rated++;
            if (opinion.get(x.id) <= 2) s.bad++;
          }
          const place = new Map(films.map((x, i) => [x.id, i]));
          const good = [...loved].filter((id) => place.has(id));
          const poor = hidden.filter((h) => h[1] <= 2.5 && place.has(h[0])).map((h) => h[0]);
          if (good.length && poor.length) {
            let right = 0;
            for (const g of good) for (const b of poor) if (place.get(g) < place.get(b)) right++;
            s.order.push(right / (good.length * poor.length));
          }
          const row = rank.recommend(before, list, { knows: known }, { size: 16, target: model.genreShare });
          s.row.push(ndcg(row.map((x) => x.id)));
          s.others += row.filter((x) => !known(x.id)).length;
        });
      }
      const people2 = sides[0].ndcg.length;
      const gain = (k) => {
        const [lo, hi] = range(sides[1][k], sides[0][k]);
        return `${((mean(sides[1][k]) / mean(sides[0][k]) - 1) * 100).toFixed(1)}% (${lo.toFixed(1)} to ${hi.toFixed(1)})`;
      };
      const line = (name, s) => `  ${name.padEnd(8)} ndcg ${mean(s.ndcg).toFixed(3)}  order ${mean(s.order).toFixed(3)}  bad ${((100 * s.bad) / s.rated).toFixed(1)}%  spread ${s.spread.size}  row ${mean(s.row).toFixed(3)}  others ${(s.others / people2).toFixed(1)}`;
      console.log(`${n} films, ${as} (${people2} people)\n${line("without", sides[0])}\n${line("with", sides[1])}\n  gain: ndcg ${gain("ndcg")}, row ${gain("row")}; ${(sides[1].ms / people2).toFixed(1)} ms each\n`);
    }
  }
};
main().catch((e) => { console.error(e); process.exit(1); });
