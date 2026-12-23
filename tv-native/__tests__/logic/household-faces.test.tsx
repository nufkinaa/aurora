// "From people you know", opened while Aurora cannot be reached: "Try again" brings the list and the faces.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockAway = true;
const mockGive = (r: object) => (mockAway ? Promise.reject(new Error('Cannot reach server')) : Promise.resolve(r));
const mockPeople = jest.fn(() => mockGive({people: [{id: 'p2', name: 'Dana'}]}));
jest.mock('../../src/api', () => ({
  api: {
    householdSeen: () => mockGive({n: 0}),
    household: () => mockGive({items: [{id: 'm1'}]}),
    recommendPeople: () => mockPeople(),
  },
}));
jest.mock('../../src/householdLive', () => ({householdChanged: () => {}, noteShown: () => {}, onHouseholdChanged: () => () => {}}));
jest.mock('../../src/usage', () => ({track: () => {}}));

import {useHousehold} from '../../src/useHousehold';

let h: ReturnType<typeof useHousehold>;
const Probe = () => {
  h = useHousehold('p1', true);
  return null;
};

test('"Try again" brings the faces too, and they are asked for once', async () => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(<Probe />);
  });
  expect([h.failed, h.faces.size]).toEqual([true, 0]);
  mockAway = false;
  await act(async () => h.again());
  expect([h.failed, h.list?.length, h.faces.get('p2')?.name]).toEqual([false, 1, 'Dana']);
  await act(async () => h.again());
  expect(mockPeople).toHaveBeenCalledTimes(2);
  await act(async () => tree.unmount());
});
