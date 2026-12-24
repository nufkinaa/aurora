// What a search's answer becomes on the page: the person or the one title that was meant, then the
// rest. A later answer only ever adds to it. Pure; the website's js/finds.js, the same rules.
import type {Episode, HeroItem, Item, ProfileState, SearchEpisode, SearchItem, SearchPerson} from './api';
import {buildTitle, placeIn} from './title/data';

const LIST = 30; // titles under the best one
const OBSCURE = 7; // …of which so many that nobody has rated
const PLACED = 560; // a match this good (the server's media/search.js) may stand large
const SURE = 900; // …and this good is what was typed
const PART = 760; // …and this good is a long title's beginning

type Answer = {results?: SearchItem[]; person?: SearchPerson | null; episode?: SearchEpisode | null; pending?: boolean};
export type Finds = {
  /** The title that was meant, shown large; `episode`: and which one of it. */
  lead: SearchItem | null;
  episode: SearchEpisode | null;
  /** Who was meant, and their titles. */
  person: SearchPerson | null;
  theirs: SearchItem[];
  /** Everything else, best first. */
  list: SearchItem[];
};
export const NOTHING: Finds = {lead: null, episode: null, person: null, theirs: [], list: []};

const tierOf = (i?: SearchItem | null) => i?.match?.tier || 0;
const byName = (i?: SearchItem | null) => i?.match?.kind === 'title' || i?.match?.kind === 'aka';
export const keyOf = (i: HeroItem) => (i as SearchItem).key || i.imdbId || i.id;

/** Good enough to show while the catalogue is still asked. */
export const isSure = (r: Answer) => !!r.episode || !!r.person?.first || tierOf(r.results?.[0]) >= SURE;
/** A sentence is a question for the recommender; a title, a name, an episode is not. */
export const isSentence = (q: string, r: Answer) =>
  q.trim().split(/\s+/).length >= 4 && !isSure(r) && !(byName(r.results?.[0]) && tierOf(r.results?.[0]) >= PART);

const ASIDE = /\b(to show|show (me|us|some\w*|any\w*))\b|\b(that|who|it) shows\b|\bon ((the|my|our) )?tv\b|\bseries of\b|\b(not|no) (an? )?(tv )?(movies?|films?|shows?|series)\b|(^|\s)(לא|בלי) (סדר(ה|ת|ות)|סרט)|(['’]d|\bwould|\bfeels?) like\b/gi;
/** …and is it one about shows? Not "show me", nor the title after "like" (the server's media/ai.js, the same). */
export const wantsShows = (q: string) =>
  /\b(shows?|(mini)?series|sitcoms?|tv)\b|סדר(ה|ת|ות)(?!י)/i.test(q.replace(ASIDE, ' ').split(/\b(like|similar to)\b|(^|\s)כמו\s/i)[0]);

// Titles people know first, in the order they came; a few of the others after them.
// Both among what is called that, and only then what has the words somewhere (an episode's name, a role).
const knownFirst = (list: SearchItem[]) => {
  const known = (i: SearchItem) => !!i.rating || !!i.inLibrary || tierOf(i) >= 1000;
  const odd = new Set(list.filter(i => !known(i)).slice(OBSCURE));
  const order = (i: SearchItem) => (tierOf(i) >= PART ? 0 : 2) + (known(i) ? 0 : 1);
  return list.filter(i => !odd.has(i)).sort((a, b) => order(a) - order(b)).slice(0, LIST);
};

export function viewOf(r: Answer, sentence = false): Finds {
  const all = r.results || [];
  const theirs = r.person?.first ? all.slice(0, r.person.count) : [];
  // (a name with neither a picture nor a year says nothing to choose by)
  let rest = all.slice(theirs.length).filter(i => i.cover || i.poster || i.year || i.inLibrary);
  // (in a sentence, a title that shares a word or two is noise)
  if (sentence) rest = rest.filter(i => tierOf(i) >= PART);
  const lead = !theirs.length && (r.episode || (byName(rest[0]) && tierOf(rest[0]) >= PLACED)) ? rest.shift() || null : null;
  // (the title itself is there and the catalogue is still asked: what only has those letters somewhere in
  // it waits, or it would stand in front of the others that are called that)
  if (r.pending && tierOf(lead) >= SURE) rest = rest.filter(i => tierOf(i) >= PART);
  return {lead, episode: (lead && r.episode) || null, person: theirs.length ? r.person! : null, theirs, list: r.episode ? [] : knownFirst(rest)};
}

/** The next answer of the same question laid under what is shown: nothing that is there moves. `late`:
 *  somebody the first answer did not know. */
export function grown(shown: Finds, next: Finds): Finds & {late: {person: SearchPerson; items: SearchItem[]} | null} {
  const have = new Set([shown.lead, ...shown.theirs, ...shown.list].filter(i => !!i).map(keyOf));
  const fresh = (i: SearchItem | null) => !!i && !have.has(keyOf(i)) && !!have.add(keyOf(i));
  const guess = !shown.lead || (tierOf(shown.lead) < PART && tierOf(next.lead) >= 1000);
  const lead = !shown.person && guess && fresh(next.lead) ? next.lead : null;
  const theirs = next.theirs.filter(fresh);
  const late = !shown.person && next.person && theirs.length ? {person: next.person, items: theirs} : null;
  // (a guess goes on standing, lower down)
  const list = [...(lead && shown.lead ? [shown.lead] : []), ...(late ? [] : theirs), ...[next.lead, ...next.list].filter(fresh)] as SearchItem[];
  return {
    lead: lead || shown.lead,
    episode: lead ? next.episode : shown.episode,
    person: shown.person && next.person?.name === shown.person.name && !shown.person.photo ? next.person : shown.person,
    theirs: shown.theirs,
    list: [...shown.list, ...list.slice(0, Math.max(0, LIST + 6 - shown.list.length))],
    late,
  };
}

/** The line under a result: why it is here, else "Film, 2021". */
export const lineOf = (i: SearchItem, between = ', ') =>
  (typeof i.why === 'string' && i.why) || ((i.match?.kind === 'episode' || i.match?.kind === 'role') && i.meta) || [i.type === 'show' ? 'Show' : 'Movie', i.year].filter(Boolean).join(between);

/** A show that is here: the episode its own page plays (one rule for every Play, as on the website). */
export const nextEpisode = (show: Item, progress: ProfileState['progress']): Episode | null =>
  placeIn(buildTitle(show, show, null, null), {progress}).ep?.local || null;
