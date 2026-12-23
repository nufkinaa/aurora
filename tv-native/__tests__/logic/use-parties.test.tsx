// The parties on Home (src/useParties.ts): asked for on arrival, then told by the server.
const mockHeard = new Map<string, (d: object) => void>();
jest.mock('../../src/realtime', () => ({onMessage: (type: string, fn: (d: object) => void) => (mockHeard.set(type, fn), () => mockHeard.delete(type))}));
const mockAsked: ((d: {parties: {code: string}[]}) => void)[] = [];
jest.mock('../../src/api', () => ({
  api: {parties: () => new Promise(r => mockAsked.push(r))},
  sameParties: (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b),
}));
import React from 'react';
import {act, create} from 'react-test-renderer';
import {useParties} from '../../src/useParties';

let shown: string[] = [];
const Page = () => {
  shown = useParties(true, 'me').map(p => p.code);
  return null;
};
const hear = (type: string, ...codes: string[]) => act(async () => mockHeard.get(type)!({parties: codes.map(code => ({code}))}));
const answer = (n: number, ...codes: string[]) => act(async () => mockAsked[n]({parties: codes.map(code => ({code}))}));
beforeEach(async () => {
  mockAsked.length = 0;
  await act(async () => void create(<Page />));
});

test('asked on arrival, then told', async () => {
  await answer(0, 'ABCD');
  expect(shown).toEqual(['ABCD']);
  await hear('party_list', 'ABCD', 'EFGH');
  expect(shown).toEqual(['ABCD', 'EFGH']);
});

test('the party that was just left is not offered again by an answer from before', async () => {
  await hear('party_list'); // (Home asked, and the player said goodbye, in the same moment)
  await answer(0, 'ABCD');
  expect(shown).toEqual([]);
});

test('nor by the question from before the line was back', async () => {
  await hear('welcome');
  await answer(1);
  await answer(0, 'ABCD');
  expect(shown).toEqual([]);
});
