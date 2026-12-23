// "From people you know" and "What you recommended": one page (src/useHousehold.ts), two lists.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockApi = {
  household: jest.fn(async () => ({items: []})),
  householdSent: jest.fn(async () => ({items: []})),
  householdSeen: jest.fn(async () => ({ok: true, n: 1})),
  recommendPeople: jest.fn(async () => ({people: []})),
};
jest.mock('../../src/api', () => ({api: new Proxy({}, {get: (_, k) => mockApi[k as 'household']}), getBaseUrl: () => '', getSession: () => null}));
jest.mock('../../src/usage', () => ({track: jest.fn()}));

import {useHousehold} from '../../src/useHousehold';

let page: ReturnType<typeof useHousehold>;
const open = (first?: string) =>
  act(async () => {
    const Page = () => {
      page = useHousehold('p1', true, first);
      return null;
    };
    TestRenderer.create(React.createElement(Page));
  });
beforeEach(() => jest.clearAllMocks());

test('what you sent says nothing of what was told to you: that is still new, and nobody hears you looked', async () => {
  await open('sent'); // (Settings, "What you recommended")
  expect(mockApi.householdSent).toHaveBeenCalled();
  expect(mockApi.householdSeen).not.toHaveBeenCalled();
  await act(async () => page.setPage('got'));
  expect(mockApi.householdSeen).toHaveBeenCalledTimes(1);
});

test('what was told to you is looked at as its page opens', async () => {
  await open();
  expect(mockApi.householdSeen).toHaveBeenCalledTimes(1);
});
