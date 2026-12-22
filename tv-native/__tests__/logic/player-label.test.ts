// What the player says is on, before and after the server's record of it is there: the same words.
import {isEpisode, lineOf, nameOf} from '../../src/playback/parts/label';
import type {Session} from '../../src/playback/session';

const p = (title: string, item: object | null, epTitle?: string) => ({title, epTitle, s: {item}}) as unknown as Session;

test('an episode has its words from the first frame', () => {
  const early = p('Ted · S1 E2', null, 'My Two Dads');
  const later = p('Ted · S1 E2', {showId: 'x', showTitle: 'Ted', season: 1, episode: 2, title: 'My Two Dads'}, 'My Two Dads');
  for (const at of [early, later]) expect([nameOf(at), lineOf(at), isEpisode(at)]).toEqual(['Ted', 'S1 E2 · My Two Dads', true]);
  expect([nameOf(p('Ted · S10E12', null)), lineOf(p('Ted · S10E12', null))]).toEqual(['Ted', 'S10 E12']);
});

test('a film keeps its name, whatever is in it', () => {
  expect([nameOf(p('Mission · Impossible', null)), lineOf(p('Mission · Impossible', null)), isEpisode(p('Arrival', null))]).toEqual(['Mission · Impossible', '', false]);
  expect(lineOf(p('Arrival', {title: 'Arrival', year: 2016}))).toBe('2016');
  expect(nameOf(p('', {title: 'Arrival'}))).toBe('Arrival');
});
