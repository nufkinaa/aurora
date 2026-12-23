// Why this title, in one short line that is true, or nothing: what Home's large
// picture says, and the cards of "Picked for you".
//
// What the ranking goes by is too loose to be said aloud: two thrillers of the same
// decade are 0.35 alike, and one stray keyword gives a title a theme ("mysterious
// death" made The Accountant² a serial-killer story). So a reason has evidence of
// its own, which somebody who knows both titles would accept:
//   Because you loved X        a tie between the two (tieOf)
//   You keep coming back to …  a theme the title clearly carries (taxonomy.js, told) and
//                              that three they have WATCHED clearly carry
//   Because you watch a lot of …   what the title mainly is, and a third of what they watch
const features = require("./features");
const tax = require("./taxonomy");

// Seen, not only put on the list or begun.
const SEEN = /^(finished|rewatch|mostly|devoted|regular|binge|marked|rated\d|loved|watching)$/;
const seen = (a) => [...(a.kinds || [])].some((k) => SEEN.test(k));

// The titles TMDB recommends beside this one, itself first (features.js: itself 1, those
// 0.8 and falling, its merely "similar" ones 0.25: those are too loose).
const besides = new WeakMap();
const beside = (v) => {
  let b = besides.get(v);
  if (!b) {
    b = { self: null, all: new Set() };
    if (v.link) {
      const top = Math.max(...v.link.w);
      v.link.k.forEach((k, i) => {
        if (v.link.w[i] === top) b.self = k;
        else if (v.link.w[i] / top > 0.26) b.all.add(k);
      });
    }
    besides.set(v, b);
  }
  return b;
};
const makers = (v) => (v.people ? [...v.people.k].filter((k) => /^people\|d/.test(features.nameOf(k))) : []);
const share = (a, b) => a.filter((x) => b.includes(x));

// (a film for small children is no reason for something for grown-ups, nor the other way round)
const apart = (a, b) => a.age != null && b.age != null && Math.min(a.age, b.age) <= 12 && Math.max(a.age, b.age) >= 16;

// How surely one title is a reason for the other. 2: the same series of films, the same
// maker, each recommended beside the other; or one of them, or four beside both, when they
// are alike too (TMDB sets Indiana Jones beside The Matrix, Endgame beside Interstellar).
// 1: the same clear subject in the same kind of story, and close besides. 0: not at all.
const tieOf = (a, b, sim = features.similarity(a, b)) => {
  if (a.col && b.col && share([...a.col.k], [...b.col.k]).length) return 2;
  if (apart(a, b)) return 0;
  if (sim >= 0.26 && share(makers(a), makers(b)).length) return 2;
  const x = beside(a);
  const y = beside(b);
  const ways = x.all.has(y.self) + y.all.has(x.self);
  const both = [...x.all].filter((k) => y.all.has(k)).length;
  if (ways === 2 || (ways && sim >= (both ? 0.28 : 0.34)) || (both >= 4 && sim >= 0.3)) return 2;
  const [ga, gb] = [a.genres || [], b.genres || []];
  return sim >= 0.3 && share(a.told || [], b.told || []).length && ga.includes(gb[0]) && gb.includes(ga[0]) ? 1 : 0;
};

// (Drama, Adventure, Mystery and the like are true of nearly anything, and say nothing)
const GENRES = {
  Action: "action", Animation: "animation", Comedy: "comedies", Crime: "crime stories", Documentary: "documentaries",
  Fantasy: "fantasy", Horror: "horror", Romance: "romances", "Sci-Fi": "sci-fi", Sport: "sports stories", Thriller: "thrillers",
  War: "war stories", Western: "westerns", "Reality-TV": "reality TV", "Game-Show": "game shows",
};
// (some come in the order of the alphabet: This Is Us is "Comedy, Drama, Romance")
const NOT_WITH = { Comedy: "Drama", Action: "Comedy", Horror: "Comedy" };
const mainly = (v) => (v.genres || []).slice(0, 2).filter((g) => !v.genres.includes(NOT_WITH[g]));

// s: a scored title (rank.js); model: person.js's. `said`: what the day's other ones say, so that
// not all five are there for the same reason while another is as true.
const reasonOf = (s, model, said = new Set()) => {
  const say = (what, line) => { said.add(what); return line; };
  const v = s.c.v;
  // (alsoloved.js: what people who love X love too)
  const fans = /^People who loved (.+) also loved this$/.exec(s.alsoLoved || "");
  if (fans && !said.has(fans[1])) return say(fans[1], `Loved by fans of ${fans[1]}`); // (one line on a small phone)

  const ties = model.pos.filter((a) => a.title !== "it").map((a) => { const sim = features.similarity(v, a.v); return { a, sim, tie: tieOf(v, a.v, sim) }; })
    .filter((t) => t.tie).sort((p, q) => q.tie - p.tie || q.sim - p.sim);
  const because = ({ a }) => say(a.title, `Because ${a.why.replace(/^you finished /, "you watched ")}`);
  const other = ties.find((t) => !said.has(t.a.title));
  if (other) return because(other);

  const watched = model.pos.filter(seen);
  const theme = (v.told || []).filter((t) => !said.has(t)).map((t) => ({ t, n: watched.filter((a) => (a.v.told || []).includes(t)).length }))
    .filter((x) => x.n >= 3).sort((p, q) => q.n - p.n)[0];
  if (theme) return say(theme.t, `You keep coming back to ${tax.said(theme.t)}`);

  if (ties.length) return because(ties[0]);
  if (fans) return `Loved by fans of ${fans[1]}`;
  const genre = mainly(v).find((g) => {
    const n = watched.filter((a) => mainly(a.v).includes(g)).length;
    return GENRES[g] && !said.has(g) && n >= 4 && n / watched.length >= 0.3;
  });
  return genre ? say(genre, `Because you watch a lot of ${GENRES[genre]}`) : null;
};

module.exports = { reasonOf, tieOf, GENRES };
