// Search opened in the seconds in which Aurora starts again: its first page is whole once the server is back.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockHears: Record<string, () => void> = {};
const mockPopular = jest.fn();
const mockAsk = jest.fn();
jest.mock('../../src/api', () => ({api: {popular: (id: string) => mockPopular(id)}}));
jest.mock('../../src/realtime', () => ({
  onMessage: (type: string, fn: () => void) => {
    mockHears[type] = fn;
    return () => void delete mockHears[type];
  },
}));
jest.mock('../../src/useSearch', () => ({canAsk: () => mockAsk()}));

import {useSearchStart} from '../../src/useSearchStart';

let now: ReturnType<typeof useSearchStart>;
const Page = () => {
  now = useSearchStart('p1');
  return null;
};
const titles = () => now.popular?.map(i => i.title);
const hello = () => act(async () => mockHears.welcome?.());

test('what found nobody is asked again when the server says hello; what is there is not', async () => {
  mockPopular.mockRejectedValueOnce(new Error('Cannot reach server')).mockResolvedValue({items: [{id: 'a', title: 'Heat', type: 'movie'}]});
  mockAsk.mockResolvedValueOnce(false).mockResolvedValue(true);
  let tree: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(<Page />);
  });
  expect(titles()).toEqual([]);
  await hello();
  expect(titles()).toEqual(['Heat']);
  expect(now.popular![0].source).toBe('downloaded');
  expect(now.askable).toBe(true);
  await hello();
  expect(mockPopular).toHaveBeenCalledTimes(2);
  await act(async () => tree!.unmount());
  expect(mockHears.welcome).toBeUndefined();
});
