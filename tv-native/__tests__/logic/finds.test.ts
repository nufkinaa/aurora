// What a search's answer becomes on the page (src/finds.ts): the rules of the website's js/finds.js.
import {grown, isSentence, isSure, lineOf, nextEpisode, viewOf, wantsShows} from '../../src/finds';
import type {SearchItem} from '../../src/api';

const it_ = (key: string, tier: number, over: object = {}) => ({key, id: key, title: key, type: 'movie', imdbId: `tt-${key}`, match: {tier, kind: 'title'}, ...over}) as unknown as SearchItem;
const keys = (l: SearchItem[]) => l.map(x => x.key);
const person = (name: string, count: number, first = true) => ({id: name, name, first, count, items: []}) as never;

test('the title that was typed stands large, the rest under it', () => {
  const r = {results: [it_('dune', 1000), it_('dune2', 900), it_('drifter', 900)]};
  const v = viewOf(r);
  expect([v.lead?.key, keys(v.list), isSure(r)]).toEqual(['dune', ['dune2', 'drifter'], true]);
  expect(isSure({results: [it_('x', 650)]})).toBe(false);
  // a word in a story is not the title that was meant
  expect(viewOf({results: [it_('x', 200, {match: {tier: 200, kind: 'synopsis'}})]}).lead).toBeNull();
});

test('a person stands first with their titles; what only carries the name comes after', () => {
  const v = viewOf({person: person('Tom Hanks', 2), results: [it_('gump', 420), it_('castaway', 420), it_('docu', 820)]});
  expect([v.person?.name, keys(v.theirs), v.lead, keys(v.list)]).toEqual(['Tom Hanks', ['gump', 'castaway'], null, ['docu']]);
});

test('the later answer only adds: nothing shown moves or goes, nothing comes twice', () => {
  const shown = viewOf({results: [it_('dune', 1000), it_('dune2', 900)]});
  let a = grown(shown, viewOf({results: [it_('dune', 1000), it_('new', 950), it_('dune2', 900)]}));
  expect([a.lead?.key, keys(a.list)]).toEqual(['dune', ['dune2', 'new']]);
  // a guess stood large and the catalogue has the title itself: that one place changes
  a = grown(viewOf({results: [it_('guess', 600), it_('b', 600)]}), viewOf({results: [it_('real', 1000), it_('guess', 600), it_('b', 600), it_('c', 580)]}));
  expect([a.lead?.key, keys(a.list)]).toEqual(['real', ['b', 'guess', 'c']]);
  // a person the first answer did not know: under everything, not in between
  a = grown(viewOf({results: [it_('docu', 900)]}), viewOf({person: person('A B', 1), results: [it_('film', 400), it_('docu', 900)]}));
  expect([a.lead?.key, a.late?.person.name, keys(a.late!.items), keys(a.list)]).toEqual(['docu', 'A B', ['film'], []]);
});

test('what nobody knows comes after what people know, and only a little of it; an episode stands alone', () => {
  const odd = Array.from({length: 12}, (_, i) => it_(`odd${i}`, 900));
  const v = viewOf({results: [it_('dune', 1000), ...odd, it_('dune2', 900, {rating: 8.4})]});
  expect([keys(v.list).slice(0, 2), v.list.length]).toEqual([['dune2', 'odd0'], 8]);
  const e = viewOf({episode: {season: 2, episode: 5} as never, results: [it_('bb', 1000, {type: 'show'}), it_('wolf', 900)]});
  expect([e.lead?.key, e.episode?.season, e.list.length]).toEqual(['bb', 2, 0]);
});

test('a sentence is a question; a name or a title is not', () => {
  expect(isSentence('something funny for the family', {results: [it_('x', 500)]})).toBe(true);
  expect(isSentence('the lord of the rings', {results: [it_('x', 1000)]})).toBe(false);
  expect(isSentence('heat', {results: []})).toBe(false);
  expect(viewOf({results: [it_('funny', 480), it_('family', 800)]}, true).list).toEqual([]);
});

test('a question about shows is one that names them: not "show me", not a title it is to be like', () => {
  const about = ['A crime show like Breaking Bad', 'a short TV series about chefs', 'סדרת מתח ישראלית טובה', "I'd like a show about chess", 'סדרה על רופאים שמטפלים בסרטן', 'which shows are good right now'];
  const not = ['something funny to watch on TV tonight', 'something to show the kids tonight', 'a thriller about a series of murders', 'a film, not a series', 'משהו אפל על רוצח סדרתי', 'כמו הסדרה פאודה אבל מצחיק', 'show me a funny movie tonight', 'a film like the show Dark', 'something like The Truman Show', 'משהו כמו הסדרה פאודה'];
  expect([...about, ...not].filter(wantsShows)).toEqual(about);
});

test("a show's next episode: the one half seen, else after the last one finished, else the first", () => {
  const show = {seasons: [{number: 0, episodes: [{id: 'x'}]}, {number: 1, episodes: [{id: 'a'}, {id: 'b'}, {id: 'c'}]}]};
  const next = (p: object) => nextEpisode(show, p as never)?.id;
  expect(next({})).toBe('a');
  expect(next({a: {finished: true}})).toBe('b');
  expect(next({a: {finished: true}, c: {position: 90, updatedAt: 5}})).toBe('c');
  expect(next({c: {finished: true}})).toBe('a');
});

test('the line of a result: a reason in words, else what it is and when', () => {
  const film = {id: 'a', type: 'movie', title: 'Paycheck', year: 2003} as SearchItem;
  expect(lineOf({...film, why: 'Memory, chase and doubt'})).toBe('Memory, chase and doubt');
  // (a title related to the best one carries its reason as data)
  expect(lineOf({...film, why: {kind: 'genre', label: 'Action'} as never})).toBe('Movie, 2003');
  expect(lineOf({...film, type: 'show', meta: 'Neo', match: {tier: 1, kind: 'role'}})).toBe('Neo');
});
