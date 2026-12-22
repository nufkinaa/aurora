// Who the Share sheet offers, and in what order (src/title/share.ts).
jest.mock('../../src/rootNav', () => ({rootNav: () => ({})}));

import type {HouseholdPerson as Person} from '../../src/api';
import {shareRows} from '../../src/title/share';

const person = (id: string, more: Partial<Person> = {}): Person => ({id, name: `Person ${id}`, state: 'ok', ...more});
const many = (guess: Record<string, Partial<Person>>) => 'abcdefghijkl'.split('').map(id => person(id, guess[id]));
const said = (rows: ReturnType<typeof shareRows>) => rows.map(r => r.head || r.key + (r.line ? `: ${r.line}` : ''));

test('in a big household who might love it stands between the ones you share with and everyone, the surest first', () => {
  const rows = shareRows(many({c: {might: 0.04}, h: {might: 0.01}, a: {might: 0.02}}), new Map([['a', 9], ['b', 5]]));
  expect(said(rows).slice(0, 8)).toEqual(['You and them', 'a: Might love it', 'b', 'Might love it', 'h', 'c', 'Everyone', 'd']);
  expect(rows.filter(r => r.p)).toHaveLength(12);
});

test('at most five in the group; the others keep the line under their name', () => {
  const rows = shareRows(many({a: {might: 0}, b: {might: 0.01}, c: {might: 0.02}, d: {might: 0.03}, e: {might: 0.04}, f: {might: 0.05}}), new Map());
  expect(said(rows).slice(0, 8)).toEqual(['Might love it', 'a', 'b', 'c', 'd', 'e', 'Everyone', 'f: Might love it']);
});

test('with few people it is only a line, and never in the place of another one', () => {
  const rows = shareRows([person('a', {might: 0.01}), person('b', {might: 0.02, state: 'sent', line: 'Already has it from you'}), person('c')], new Map());
  expect(said(rows)).toEqual(['a: Might love it', 'b: Already has it from you', 'c']);
});
