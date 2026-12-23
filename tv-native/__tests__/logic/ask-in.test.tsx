// Asking people in to watch together from the player (src/askIn.ts, the TV's and the phone's).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockParty = {current: null as null | {members: object[]}};
const mockAskMore = jest.fn();
jest.mock('../../src/party', () => ({
  get party() {
    return mockParty;
  },
  askMore: (to: string[]) => mockAskMore(to),
}));
jest.mock('../../src/api', () => ({api: {askable: async () => ({people: []}), household: async () => ({}), householdSent: async () => ({})}}));

import type {HouseholdPerson} from '../../src/api';
import {useAskIn} from '../../src/askIn';

const who = (id: string) => ({id, name: id}) as HouseholdPerson;

test('two people asked one right after the other come into one party', async () => {
  let there = () => {};
  const startParty = jest.fn(() => new Promise<void>(r => (there = () => ((mockParty.current = {members: []}), r()))));
  let list!: ReturnType<typeof useAskIn>;
  const session = {profileId: 'p1', titleLike: () => ({id: 'm1', title: 'Up', type: 'movie'}), startParty} as never;
  const List = () => ((list = useAskIn(session)), null);
  await act(async () => void TestRenderer.create(<List />));
  await act(async () => void list.ask(who('dan')));
  await act(async () => void list.ask(who('noa')));
  await act(async () => there());
  expect(startParty.mock.calls).toEqual([[['dan']]]);
  expect(mockAskMore.mock.calls).toEqual([[['noa']]]);
  expect([...list.asked]).toEqual(['dan', 'noa']);
});
