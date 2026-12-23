// What a search's answer becomes on the page: the person or the one title that
// was meant, then the rest. A later answer only ever adds to it. No imports:
// test/finds.test.js runs it as it is.

const LIST = 30; // titles under the best one
const OBSCURE = 7; // …of which so many that nobody has rated
const PLACED = 560; // a match this good (media/search.js tiers) may stand large
const SURE = 900; // …and this good is what was typed
const PART = 760; // …and this good is a long title's beginning

const tierOf = (it) => (it && it.match && it.match.tier) || 0;
const byName = (it) => !!it && !!it.match && (it.match.kind === "title" || it.match.kind === "aka");

// Is the first answer good enough to show while the catalogue is still asked?
export const isSure = (r) => !!r && (!!r.episode || !!(r.person && r.person.first) || tierOf((r.results || [])[0]) >= SURE);

// A sentence is a question for the recommender; a title, a name, an episode is not.
export const isSentence = (q, r) => q.trim().split(/\s+/).length >= 4 && !isSure(r) && !(byName(((r && r.results) || [])[0]) && tierOf(r.results[0]) >= PART);

// …and is it one about shows? Not "show me", nor the title after "like" (the server's media/ai.js, the same).
const ASIDE = /\b(to show|show (me|us|some\w*|any\w*))\b|\b(that|which|who|it) shows\b|\bon ((the|my|our) )?tv\b|\bseries of\b|\b(not|no) (an? )?(tv )?(movies?|films?|shows?|series)\b|(^|\s)(לא|בלי) (סדר(ה|ת|ות)|סרט)|(['’]d|\bwould|\bfeels?) like\b/gi;
export const wantsShows = (q) =>
  /\b(shows?|(mini)?series|sitcoms?|tv)\b|סדר(ה|ת|ות)(?!י)/i.test(q.replace(ASIDE, " ").split(/\b(like|similar to)\b|(^|\s)כמו\s/i)[0]);

// Titles people know first, in the order they came; a few of the others after them. Both among
// what is called that, and only then what has the words somewhere (an episode's name, a role).
const knownFirst = (list) => {
  const known = (it) => !!it.rating || !!it.inLibrary || tierOf(it) >= 1000;
  const good = (it) => tierOf(it) >= PART;
  const odd = new Set(list.filter((it) => !known(it)).slice(OBSCURE));
  const order = (it) => (good(it) ? 0 : 2) + (known(it) ? 0 : 1);
  return list.filter((it) => !odd.has(it)).sort((a, b) => order(a) - order(b)).slice(0, LIST);
};

// answer -> { lead, episode, person, theirs, list }
//   lead    the title that was meant, shown large     episode  …and which one of it
//   person  who was meant; theirs: their titles       list     everything else, best first
export const viewOf = (r, { sentence = false } = {}) => {
  const all = (r && r.results) || [];
  const person = (r && r.person) || null;
  const theirs = person && person.first ? all.slice(0, person.count) : [];
  // (a name with neither a picture nor a year says nothing to choose by)
  let rest = all.slice(theirs.length).filter((it) => it.cover || it.poster || it.year || it.inLibrary);
  // (in a sentence, a title that shares a word or two is noise)
  if (sentence) rest = rest.filter((it) => tierOf(it) >= PART);
  const lead = !theirs.length && (r.episode || (byName(rest[0]) && tierOf(rest[0]) >= PLACED)) ? rest.shift() || null : null;
  // (the title itself is there and the catalogue is still asked: what only has those letters
  // somewhere in it waits, or it would stand in front of the others that are called that)
  if (r.pending && tierOf(lead) >= SURE) rest = rest.filter((it) => tierOf(it) >= PART);
  return { lead, episode: (lead && r.episode) || null, person: theirs.length ? person : null, theirs, list: r.episode ? [] : knownFirst(rest) }; // (an episode was asked for: that one)
};

// The next answer, laid under what is shown: nothing that is there moves.
// -> what to add: `lead` only when nothing stands large yet, or what does was a
// guess and this is the title itself; `theirs` to the person's row; `row` when
// the person is only known now ({ person, items }); `list` to the rest.
export const added = (shown, next) => {
  const have = new Set([shown.lead, ...shown.theirs, ...shown.list].filter(Boolean).map((it) => it.key));
  const fresh = (it) => !!it && !have.has(it.key) && !!have.add(it.key);
  const guess = !shown.lead || (tierOf(shown.lead) < PART && tierOf(next.lead) >= 1000);
  const lead = next.lead && !shown.person && guess && fresh(next.lead) ? next.lead : null;
  const theirs = next.theirs.filter(fresh);
  const list = [next.lead, ...next.list].filter(fresh);
  if (lead && shown.lead) list.unshift(shown.lead); // (the guess goes on standing, lower down)
  return {
    lead,
    theirs: shown.person ? theirs : [],
    row: !shown.person && next.person && theirs.length ? { person: next.person, items: theirs } : null,
    list: list.slice(0, Math.max(0, LIST + 6 - shown.list.length)),
  };
};

// The second line of a result: "Film · 2021", an episode's name, a character.
export const lineOf = (it) => (it.why && typeof it.why === "string" ? it.why : it.match && (it.match.kind === "episode" || it.match.kind === "role") && it.meta) || [it.type === "show" ? "Show" : "Movie", it.year].filter(Boolean).join(" \u00b7 ");

// Where Play leads. Not here yet: the title's page, which presses its own Play.
export const playHref = (it, episode = null) => {
  if (episode && episode.play) return `#/play/${encodeURIComponent(episode.play.id)}`;
  const at = episode ? `?s=${episode.season}&e=${episode.episode || 1}&save=1` : "?save=1";
  if (it.type !== "show") return it.inLibrary ? `#/play/${encodeURIComponent(it.inLibrary)}` : `#/discover/movie/${it.imdbId}?save=1`;
  if (it.inLibrary && !episode) return null; // (the next episode has to be looked up: playShow)
  return it.imdbId ? `#/discover/series/${it.imdbId}${at}` : `#/show/${it.inLibrary}${at}`;
};
export const pageHref = (it, episode = null) => {
  if (episode && it.imdbId) return `#/discover/series/${it.imdbId}?s=${episode.season}&e=${episode.episode || 1}`;
  if (it.inLibrary) return `#/${it.type === "show" ? "show" : "movie"}/${it.inLibrary}`;
  return `#/discover/${it.type === "show" ? "series" : "movie"}/${it.imdbId}`;
};
