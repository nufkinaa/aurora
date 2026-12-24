// One plain fact about a title that helps somebody decide: what Home's large picture says when
// nothing true can be said of the person's taste (reason.js: that always goes first). None is a
// guess: each stands in the catalogue's own record of the title or is counted from all of them.
// The better ones, in this order:
//   New on Aurora, New episodes on Aurora     in the last three weeks
//   The third of 4 movies                     where its title does not say so
//   By the director of X                      X: one they have seen, else that maker's best known
//                                             good one, of the same kind of story
//   Won 4 Oscars                              or Emmys, Golden Globes, BAFTAs (titleindex.js, noteAwards)
//   A silent movie, Based on a true story
//   The whole story in 6 episodes             a miniseries that is over
//   With Tom Hanks                            its first name, or two, when nearly everybody knows them
//   Among the 100 best rated movies, A top rated thriller, Nominated for 5 Emmys
//   Popular on Aurora                         with the others of this server
//   The first of 4 movies
//   A Korean spy show, A heist movie, A Christmas movie, Made in stop motion
//   New to watch at home                      a movie; a show: New this month
// and those that say less:
//   Popular right now, Complete in 24 episodes, With … (less known), Based on a book (a comic),
//   A British show
// One title is a movie or a show, in these words, as everywhere on the screen: never a film or a series.
// The year, the length, the genre and the score stand beside the line already: none of them is one.

const DAY = 86400000;
const FITS = 35; // letters of the usual width: one line on the smallest phone (320 px)
const letters = (s) => s.length + ((s.match(/[MW@&]|[mw]/g) || []).length - (s.match(/[ijl.,:'!|I]/g) || []).length) / 2;
const KNOWN = { movie: 3000, tv: 1000 }; // votes: most people have heard of it
const GOOD = { movie: 7, tv: 7.5 }; // (nobody is won by "By the director of The Marvels")

// What a title is before all else, by TMDB, which names that first (a catalogue names them by the
// alphabet), and the words for one of them: a movie, a show. (Nobody says a thriller show, and a
// comedy show is somebody at a microphone, a horror show a bad evening.) Drama is said of nearly everything.
const FIRST = {
  28: "Action", 12: "Adventure", 16: "Animation", 35: "Comedy", 80: "Crime", 99: "Documentary", 18: "Drama", 10751: "Family", 14: "Fantasy", 36: "History",
  27: "Horror", 9648: "Mystery", 10749: "Romance", 878: "Sci-Fi", 53: "Thriller", 10752: "War", 37: "Western", 10759: "Action",
};
const ONE = {
  Action: ["action movie", "action show"], Animation: ["animated movie", "animated show"], Comedy: ["comedy", "comedy"], Crime: ["crime movie", "crime show"],
  Documentary: ["documentary", "documentary"], Fantasy: ["fantasy movie", "fantasy show"], Horror: ["horror movie", "horror story"], Mystery: ["mystery", "mystery show"],
  Romance: ["romance", "romance"], "Sci-Fi": ["sci-fi movie", "sci-fi show"], Thriller: ["thriller", "thriller"], War: ["war movie", "war drama"], Western: ["western", "western"],
};
// (nobody is told that Parasite is a comedy, or The Seventh Seal a fantasy movie)
const NOT_BESIDE = { Comedy: ["Drama", "Thriller", "Crime", "Horror", "War"], Fantasy: ["Drama"], Action: ["Drama"] };
const kindOf = (rec) => {
  const ids = rec.gid || [];
  const all = rec.g || [];
  const g = ids.includes(16) ? "Animation" : ids.includes(99) ? "Documentary" : FIRST[ids[0]];
  return g && all.includes(g) && !(NOT_BESIDE[g] || []).some((x) => all.includes(x)) ? g : null;
};
const oneOf = (rec, of) => of[rec.k === "tv" ? 1 : 0];

// What it is about says more than its genre, where the title clearly carries it (taxonomy.js, told;
// `sure`: how clearly) and it gives nothing away.
const ABOUT = {
  heist: { in: ["Crime"], not: "Horror", sure: 1, word: /^(heist|bank heist|bank robbery|caper)$/, say: ["heist movie", "heist show"] },
  space: { in: ["Sci-Fi"], sure: 1.2, word: /^(space opera|spaceship|outer space|space station|space battle)$/, say: ["movie set in space", "show set in space"] },
  "time-travel": { in: ["Sci-Fi", "Fantasy"], sure: 1, unless: "space", say: ["time travel movie", "time travel show"] },
  espionage: { in: ["Action", "Thriller", "Drama"], sure: 1, say: ["spy movie", "spy show"] },
  courtroom: { in: ["Drama"], not: "Comedy", sure: 1.5, say: ["legal drama", "legal drama"] },
  whodunit: { in: ["Mystery"], sure: 1, say: ["murder mystery", "murder mystery"] },
  detective: { in: ["Crime", "Mystery"], sure: 1.2, say: [null, "detective show"] },
  "vampires-werewolves": { in: ["Horror", "Fantasy"], sure: 1.2, word: /vampire/, say: ["vampire movie", "vampire show"] },
  zombies: { in: ["Horror"], sure: 1, say: ["zombie movie", "zombie show"] },
  survival: { in: ["Adventure", "Action", "Drama"], sure: 1.2, say: ["survival story", "survival story"] },
  holiday: { in: ["Comedy", "Family", "Romance", "Animation"], drawn: true, sure: 1, word: /christmas/, say: ["Christmas movie", "Christmas show"] },
};
// Where it is from: one country alone, and its language says so too. (Not the United States: that is
// said of most.)
const FROM = {
  "en/GB": "British", "ko/KR": "Korean", "ja/JP": "Japanese", "fr/FR": "French", "es/ES": "Spanish", "es/MX": "Mexican", "es/AR": "Argentinian", "it/IT": "Italian", "de/DE": "German",
  "sv/SE": "Swedish", "da/DK": "Danish", "no/NO": "Norwegian", "fi/FI": "Finnish", "is/IS": "Icelandic", "nl/NL": "Dutch", "pl/PL": "Polish", "pt/BR": "Brazilian", "tr/TR": "Turkish", "he/IL": "Israeli",
  "hi/IN": "Indian", "ta/IN": "Indian", "te/IN": "Indian", "zh/CN": "Chinese", "th/TH": "Thai", "en/AU": "Australian", "en/IE": "Irish",
};
const subjectOf = (rec, v) => {
  const kind = kindOf(rec);
  if (kind === "Documentary") return null;
  const a = (words) => `${/^[AEIOU]/i.test(words) ? "An" : "A"} ${words}`;
  if (kind === "Animation" && rec.lang === "ja") return a(oneOf(rec, ["anime movie", "anime show"]));
  const all = rec.g || [];
  const told = v.told || [];
  // (nobody has to be told that Zombieland is a zombie movie)
  const inTitle = (words) => words.toLowerCase().split(" ").some((w) => !/^(movie|show|story|drama|set|in)$/.test(w) && rec.title.toLowerCase().includes(w));
  const about = Object.entries(ABOUT).find(([slug, x]) => told.includes(slug) && v.themes[slug] >= x.sure && oneOf(rec, x.say) && !told.includes(x.unless)
    && (kind !== "Animation" || x.drawn) && x.in.some((g) => all.includes(g)) && !all.includes(x.not) && (!x.word || (rec.kw || []).some(([, k]) => x.word.test(k))) && !inTitle(oneOf(rec, x.say)));
  const from = (rec.cc || []).length === 1 ? FROM[`${rec.lang}/${rec.cc[0]}`] : null;
  if (about) return a(`${from ? `${from} ` : ""}${oneOf(rec, about[1].say)}`);
  return from ? a(`${from} ${oneOf(rec, ONE[kind] || ["movie", "show"])}`) : null;
};

const makersOf = (rec) => (rec.k === "tv" ? rec.cre : rec.dir) || [];
const faces = (rec, n = 2) => ((rec.g || []).some((g) => g === "Animation" || g === "Documentary") ? [] : (rec.cast || []).slice(0, n)); // (nobody sees who lends a voice)
const known = (rec) => (rec.vc || 0) >= KNOWN[rec.k];

// What only all of them together tell: who made what, whose face is known, and the best of each
// kind. entries: [{ id, rec }]
const worldOf = (entries) => {
  const by = new Map(); // maker -> their well-known titles, the best known first
  const leads = new Map(); // face -> how many well-known titles they lead
  const seenIn = new Map(); // face -> in how many they are among the first four
  const add = (map, [p]) => map.set(p, (map.get(p) || 0) + 1);
  const kinds = new Map(); // "movie|Horror", and "movie|" for all -> [{ id, score }]
  const mean = { movie: 6.8, tv: 7.8 };
  for (const { id, rec } of entries) {
    if (rec.lite || !known(rec)) continue;
    for (const [p] of makersOf(rec)) { if (!by.has(p)) by.set(p, []); by.get(p).push(rec); }
    for (const p of faces(rec)) add(leads, p);
    for (const p of faces(rec, 4)) add(seenIn, p);
    // (few votes count as the usual score: 9.1 from 1,000 people is not yet better than 8.7 from 20,000)
    const m = KNOWN[rec.k];
    const score = (rec.va * rec.vc + mean[rec.k] * m) / (rec.vc + m);
    const g = kindOf(rec);
    for (const k of g ? [`${rec.k}|`, `${rec.k}|${g}`] : [`${rec.k}|`]) { if (!kinds.has(k)) kinds.set(k, []); kinds.get(k).push({ id, score }); }
  }
  for (const list of by.values()) list.sort((a, b) => b.vc - a.vc);
  const best = new Set(); // of all: once most of the well-known ones are here, and half as many as are said to be
  const top = new Set(); // of its kind
  for (const [k, list] of kinds) {
    const all = k.endsWith("|");
    if (list.length < (all ? 300 : 40) || (!all && !ONE[k.split("|")[1]])) continue;
    list.sort((a, b) => b.score - a.score);
    for (const { id } of list.slice(0, all ? Math.min(50, Math.round(list.length * 0.05)) : Math.round(list.length * 0.08))) (all ? best : top).add(id);
  }
  const least = (map, n) => new Set([...map].filter(([, x]) => x >= n).map(([p]) => p));
  return { by, best, top, stars: least(leads, 4), names: least(seenIn, 2) };
};

// "Won 4 Oscars. 160 wins & 220 nominations total" -> "Won 4 Oscars" (its page's source says it
// so; the rest of that is won at festivals nobody has heard of)
const prizeOf = (said) => {
  const [, how, n, what] = /^(Won|Nominated for) (\d+) (?:Primetime )?(Oscar|Emmy|Golden Globe|BAFTA)(?: Award)?s?\b/i.exec(said || "") || [];
  return +n ? `${how} ${+n > 1 ? n : /^[OE]/i.test(what) ? "an" : "a"} ${what}${+n > 1 ? "s" : ""}` : null;
};

const SOURCES = [
  [/^based on (novel or book|young adult novel|children's book|memoir or autobiography)$/, "book"], [/^based on (comic|graphic novel)$/, "comic"],
];

// Two of one name (Dexter: Resurrection, Dexter: New Blood; Star Trek, Star Trek: Picard).
const sameName = (a, b) => { const [x, y] = [a, b].map((t) => ` ${t.split(/: | [-–] /)[0].toLowerCase()} `); return x.includes(y) || y.includes(x); };
// Of one kind of story: "By the director of Joker" is no word for The Hangover, nor Schindler's List
// one for Indiana Jones.
const LOOSE = ["Drama", "Adventure"];
const alike = (a, b) => a.k === b.k && ((a.g || []).some((g) => !LOOSE.includes(g) && (b.g || []).includes(g)) || [a, b].every((r) => (r.gid || [])[0] === 18));
const forFamilies = (rec) => (rec.g || []).some((g) => g === "Family" || g === "Animation");

// New here, or new episodes of something that was. (A show's own time is that of its newest file.)
const arrivalOf = (item, now) => {
  const recent = (at) => !!at && at <= now && now - at < 21 * DAY;
  if (!item || !recent(item.addedAt)) return null;
  const files = (item.seasons || []).flatMap((s) => (s.episodes || []).map((e) => e.addedAt)).filter(Boolean);
  return !files.length || recent(Math.min(...files)) ? "New on Aurora" : "New episodes on Aurora";
};

const PLACES = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const NUMBERED = /\d|\b(ii|iii|iv|v|vi|part|vol|chapter|episode|two|three|four)\b/i;

// All that can be said of one: { good, weak }, the best first.
//   v       its vector (features.js): the themes it clearly carries
//   world   worldOf of the whole index
//   loved   ids they have seen and liked, the most liked first; not: ids they did not like
//   child   a child's Home; may: (rec) => may this one be named there
//   own     this server's copy, if it has one; homeAt: since when a movie can be had at home
//   place   { n, of }: the how manieth movie of its series it is
//   liked   popular with the others here; popular: everywhere, right now
const factsOf = (rec, { v = {}, world, loved = [], not = new Set(), child = false, may = () => true, own = null, homeAt = null, place = null, liked = false, popular = false, now = Date.now() }) => {
  const good = [];
  const weak = [];
  const say = (line, to = good) => { if (line && letters(line) <= FITS) to.push(line); };
  const kw = (rec.kw || []).map(([, name]) => name);
  const is = (g) => (rec.g || []).includes(g);
  const recent = (at) => at != null && at <= now && now - at < 30 * DAY;
  const at = place && place.of > 2 && PLACES[place.n] ? `The ${PLACES[place.n]} of ${place.of} movies` : null;

  say(arrivalOf(own, now));
  if (at && place.n > 1 && !NUMBERED.test(rec.title)) say(at);
  // …of the same maker, or the same two
  const mine = makersOf(rec).map(([p]) => p);
  const others = [...new Set(mine.flatMap((p) => world.by.get(p) || []))]
    .filter((o) => o.id !== rec.id && !(rec.col && o.col && rec.col[0] === o.col[0]) && !sameName(o.title, rec.title) && !not.has(o.id) && alike(o, rec)
      && makersOf(o).length === mine.length && makersOf(o).every(([p]) => mine.includes(p)) && may(o) && (!child || forFamilies(o)));
  const by = (o) => `By the ${oneOf(rec, ["director", "creator"])}${mine.length > 1 ? "s" : ""} of ${o.title}`;
  const fit = (list) => list.map(by).find((l) => letters(l) <= FITS);
  say(fit(loved.map((id) => others.find((o) => o.id === id)).filter(Boolean)) || fit(others.filter((o) => o.va >= GOOD[o.k] && o.vc >= (rec.vc || 0) / 2)));
  const won = /^Won/.test(rec.aw || "");
  if (won) say(rec.aw);
  if (rec.k === "movie" && rec.year <= 1931 && kw.includes("silent film")) say("A silent movie");
  // (TMDB says so of The Lighthouse too)
  if (kw.includes("based on true story") && !is("Documentary") && !is("Horror") && (is("Biography") || is("History"))) say("Based on a true story");
  const anthology = kw.includes("anthology"); // (each season its own story, and its own cast)
  const over = rec.k === "tv" && rec.st === "Ended" && !anthology ? rec.eps || 0 : 0;
  const whole = over > 1 && over <= 12 && !is("Documentary") && kw.some((k) => /^(mini ?series|limited series)$/.test(k)) && !kw.some((k) => /^(sequel|marvel cinematic universe.*)$/.test(k));
  if (whole) say(`The whole story in ${over} episodes`);
  // (the second name only after the first: alone it would pass for the lead's)
  const cast = (who, to) => {
    const [one, two] = anthology ? [] : faces(rec);
    if (!one || !who.has(one[0])) return false;
    const both = two && who.has(two[0]) ? `With ${one[1]} and ${two[1]}` : "";
    say(both && letters(both) <= FITS ? both : `With ${one[1]}`, to);
    return true;
  };
  const star = !child && cast(world.stars, good); // (few children choose by an actor)
  if (world.best.has(rec.id)) say(`Among the 100 best rated ${oneOf(rec, ["movies", "shows"])}`);
  if (world.top.has(rec.id)) say(`A top rated ${oneOf(rec, ONE[kindOf(rec)])}`);
  if (!won) say(rec.aw);
  if (liked) say("Popular on Aurora");
  if (at && place.n === 1) say(at);
  const subject = subjectOf(rec, v);
  const bare = /^An? [A-Z]\w+ (movie|show)$/.test(subject || "") && !/Christmas/.test(subject);
  if (!bare) say(subject);
  if (is("Animation") && kw.includes("stop motion")) say("Made in stop motion");
  if (rec.k === "tv" ? recent(Date.parse(rec.rel)) : recent(homeAt)) say(rec.k === "tv" ? "New this month" : "New to watch at home");

  if (popular) say("Popular right now", weak);
  if (!whole && over > 3 && over <= 60) say(`Complete in ${over} episodes`, weak);
  if (!star) cast(world.names, weak);
  const from = SOURCES.find(([re]) => kw.some((k) => re.test(k)));
  if (from && !(from[1] === "comic" && (v.told || []).includes("superhero"))) say(`Based on a ${from[1]}`, weak);
  if (bare) say(subject, weak);
  return { good, weak };
};

// The one for today, given what the day's other ones say (`said`): of the better lines, then of the
// weaker, one of a sort nobody has said, or else said once; and only then the very same line again.
const sortOf = (line) => line.split(" ")[0].replace(/^An$/, "A");
const pickOf = (said, ...lists) => {
  const times = (l) => said.filter((x) => x && sortOf(x) === sortOf(l)).length;
  for (const list of lists) {
    const line = list.find((l) => !times(l)) || list.find((l) => times(l) < 2 && !said.includes(l));
    if (line) return line;
  }
  return lists.flat().find((l) => times(l) < 2) || null;
};

// (what TMDB calls it first and second)
const firstTwo = (rec) => ((rec && rec.gid) || []).slice(0, 2).flatMap((id) => (id === 10765 ? ["Sci-Fi", "Fantasy"] : FIRST[id] || []));

module.exports = { worldOf, factsOf, pickOf, prizeOf, arrivalOf, firstTwo, letters, FITS };
