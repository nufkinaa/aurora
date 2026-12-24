// Why this title, in one short line that is true, or nothing: what Home's large picture
// says, the cards of its rows and the rows' own headings, and so "Help me choose", which
// takes its titles from those rows. All that is said of a person's taste is written here.
//
// What the ranking goes by is too loose to be said aloud: two thrillers of the same
// decade are 0.35 alike, and one stray keyword gives a title a theme ("mysterious
// death" made The Accountant² a serial-killer story). So a reason has evidence of
// its own, which somebody who knows both titles would accept:
//   Loved by fans of X         the figures say so, and the two have a main genre in common
//   Because you loved X        a tie between the two (tieOf)
//   You keep coming back to …  a theme the title clearly carries (taxonomy.js, told) and
//                              that three they have WATCHED clearly carry
//   Because you watch a lot of …   what the title mainly is, and a third of what they watch
const features = require("./features");
const tax = require("./taxonomy");
const { firstTwo } = require("./fact");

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
// 1: two films, or two series, with the same clear subject in the same kind of story, and
// close besides. 0: not at all.
const tieOf = (a, b, sim = features.similarity(a, b)) => {
  if (a.col && b.col && share([...a.col.k], [...b.col.k]).length) return 2;
  if (apart(a, b)) return 0;
  if (sim >= 0.26 && share(makers(a), makers(b)).length) return 2;
  const x = beside(a);
  const y = beside(b);
  const ways = x.all.has(y.self) + y.all.has(x.self);
  const both = [...x.all].filter((k) => y.all.has(k)).length;
  const [ga, gb] = [a.genres || [], b.genres || []];
  const same = share(a.told || [], b.told || []).length;
  // (Crime holds the thief and the detective alike: Lupin is no reason for DCI Banks)
  const near = same || !(ga.includes("Crime") && gb.includes("Crime"));
  if (ways === 2 || (near && ((ways && sim >= (both ? 0.28 : 0.34)) || (both >= 4 && sim >= 0.3)))) return 2;
  return sim >= 0.3 && same && !a.tv === !b.tv && ga.includes(gb[0]) && gb.includes(ga[0]) ? 1 : 0;
};

const GENRES = {
  Action: "action", Adventure: "adventures", Animation: "animation", Biography: "true stories", Comedy: "comedies", Crime: "crime stories",
  Documentary: "documentaries", Drama: "dramas", Family: "family movies", Fantasy: "fantasy", "Game-Show": "game shows", History: "history", Horror: "horror",
  Music: "music", Mystery: "mysteries", News: "news", "Reality-TV": "reality TV", Romance: "romances", "Sci-Fi": "sci-fi", Short: "short movies",
  Sport: "sports stories", "Talk-Show": "talk shows", Thriller: "thrillers", War: "war stories", Western: "westerns",
};
// (true of nearly anything: nobody "watches a lot of" them)
const VAGUE = new Set(["Adventure", "Biography", "Drama", "Family", "History", "Music", "Mystery", "News", "Short", "Talk-Show"]);
// (some come in the order of the alphabet: This Is Us is "Comedy, Drama, Romance")
const NOT_WITH = { Comedy: "Drama", Action: "Comedy", Horror: "Comedy" };
const mainly = (v) => (v.genres || []).slice(0, 2).filter((g) => !v.genres.includes(NOT_WITH[g]));

// The lines themselves, for a title and for the heading of a row alike.
const OFTEN = 3; // this many watched: somebody "keeps coming back"
const becauseOf = (a) => `Because ${a.why.replace(/^(you finished|you watched most of|you've seen) /, "you watched ")}`;
const themeOf = (slug, watched) => `${watched >= OFTEN ? "You keep coming back to" : "Because you like"} ${tax.said(slug)}`;
const genreOf = (g) => `Because you like ${GENRES[g] || g.toLowerCase()}`; // (one they chose in Preferences)

// Whose fans love this title too (alsoloved.js), or null: with common ground only. (The figures
// also say that who loved The Others loved Shrek: true of many, and no reason.)
const fansOf = (s, model) => {
  const [, title] = /^People who loved (.+) also loved this$/.exec(s.alsoLoved || "") || [];
  const a = title && model.pos.find((x) => x.title === title);
  const main = (v) => (v.genres || []).slice(0, 3);
  return a && !apart(s.c.v, a.v) && share(main(s.c.v), main(a.v)).length ? title : null;
};

// s: a scored title (rank.js); model: person.js's. `said`: what the day's other ones say, so that
// not all five are there for the same reason while another is as true.
const reasonOf = (s, model, said = new Set()) => {
  const say = (what, line) => { said.add(what); return line; };
  const v = s.c.v;
  const fans = fansOf(s, model);
  if (fans && !said.has(fans)) return say(fans, `Loved by fans of ${fans}`); // (one line on a small phone)

  // (never by its own name: the new Moana "because you loved Moana")
  const ties = model.pos.filter((a) => a.title !== "it" && a.title !== (s.c.rec || {}).title).map((a) => { const sim = features.similarity(v, a.v); return { a, sim, tie: tieOf(v, a.v, sim) }; })
    .filter((t) => t.tie).sort((p, q) => q.tie - p.tie || q.sim - p.sim);
  const because = ({ a }) => say(a.title, becauseOf(a));
  const other = ties.find((t) => !said.has(t.a.title));
  if (other) return because(other);

  const watched = model.pos.filter(seen);
  const theme = (v.told || []).filter((t) => !said.has(t)).map((t) => ({ t, n: watched.filter((a) => (a.v.told || []).includes(t)).length }))
    .filter((x) => x.n >= OFTEN).sort((p, q) => q.n - p.n)[0];
  if (theme) return say(theme.t, themeOf(theme.t, theme.n));

  if (ties.length) return because(ties[0]);
  if (fans) return `Loved by fans of ${fans}`;
  // (a catalogue names them by the alphabet, so Sleepy Hollow was Action first: TMDB has to agree)
  const own = firstTwo(s.c.rec);
  const genre = mainly(v).find((g) => {
    const n = watched.filter((a) => mainly(a.v).includes(g)).length;
    return GENRES[g] && (!own.length || own.includes(g)) && !VAGUE.has(g) && !said.has(g) && n >= 4 && n / watched.length >= 0.3;
  });
  return genre ? say(genre, `Because you watch a lot of ${GENRES[genre]}`) : null;
};

module.exports = { reasonOf, fansOf, tieOf, becauseOf, themeOf, genreOf, seen };
