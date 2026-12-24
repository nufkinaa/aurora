// What a search's answer becomes on the page (src/finds.ts): the rules of the website's js/finds.js.
import {grown, isSentence, isSure, lineOf, nextEpisode, viewOf, wantsShows} from '../../src/finds';
import type {SearchItem} from '../../src/api';

const it_ = (key: string, tier: number, over: object = {}) => ({key, id: key, title: key, type: 'movie', year: 2020, imdbId: `tt-${key}`, match: {tier, kind: 'title'}, ...over}) as unknown as SearchItem;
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

test('what is called that stands under the title, before what only has the letters in it', () => {
  const v = viewOf({results: [it_('silo', 1000), it_('silo2019', 900), it_('chicago', 420, {rating: 8}), it_('nameless', 900, {year: null}), it_('drawn', 900, {year: null, cover: '/x.jpg'})]});
  expect(keys(v.list)).toEqual(['silo2019', 'drawn', 'chicago']); // (neither a picture nor a year: nothing to choose by)
  // …and while the catalogue is still asked, the rest waits for it
  const weak = [it_('destroyer', 700), it_('coda', 360)];
  const first = viewOf({pending: true, results: [it_('troy', 1000), it_('troy2', 900), ...weak]});
  expect([first.lead?.key, keys(first.list)]).toEqual(['troy', ['troy2']]);
  expect(keys(grown(first, viewOf({results: [it_('troy', 1000), it_('fall', 900), it_('troy2', 900), ...weak]})).list)).toEqual(['troy2', 'fall', 'destroyer', 'coda']);
  expect(keys(viewOf({pending: true, results: weak}).list)).toEqual(['coda']); // (nothing is called that: what there is)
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
  const season = (number: number, ids: string[]) => ({number, episodes: ids.map((id, i) => ({id, season: number, episode: i + 1}))});
  const show = {type: 'show', seasons: [season(0, ['x']), season(1, ['a', 'b', 'c'])]} as never;
  const next = (p: object) => nextEpisode(show, p as never)?.id;
  expect(next({})).toBe('a');
  expect(next({a: {finished: true}})).toBe('b');
  expect(next({a: {finished: true}, c: {position: 900, updatedAt: 5}})).toBe('c');
  expect(next({c: {finished: true}})).toBe('a');
});

test("a show's next episode is the one its page plays: not one looked into for a moment, not a second copy of the last one, and in a second round the next one of it", () => {
  const day = 86400e3;
  const now = Date.now();
  const seen = (ago: number) => ({finished: true, position: 2600, duration: 2600, updatedAt: now - ago * day});
  const show = {
    type: 'show',
    seasons: [
      {number: 1, episodes: [{id: 'a', season: 1, episode: 1}, {id: 'a-4k', season: 1, episode: 1}, {id: 'b', season: 1, episode: 2}, {id: 'c', season: 1, episode: 3}]},
      {number: 2, episodes: [{id: 'd', season: 2, episode: 1}]},
    ],
  } as never;
  const next = (p: object) => nextEpisode(show, p as never);
  expect(next({d: {position: 25, duration: 2600, updatedAt: now - 9 * day}, a: seen(3), b: seen(2)})).toMatchObject({id: 'c', season: 1, episode: 3});
  expect(next({a: seen(1)})?.id).toBe('b');
  expect(next({a: seen(1), b: seen(90), c: seen(89), d: seen(88)})?.id).toBe('b');
});

test('the line of a result: a reason in words, else what it is and when', () => {
  const film = {id: 'a', type: 'movie', title: 'Paycheck', year: 2003} as SearchItem;
  expect(lineOf({...film, why: 'Memory, chase and doubt'})).toBe('Memory, chase and doubt');
  // (a title related to the best one carries its reason as data)
  expect(lineOf({...film, why: {kind: 'genre', label: 'Action'} as never})).toBe('Movie, 2003');
  expect(lineOf({...film, type: 'show', meta: 'Neo', match: {tier: 1, kind: 'role'}})).toBe('Neo');
});
