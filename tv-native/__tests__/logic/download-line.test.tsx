// Settings' line about the downloads (src/useDownloadLine.ts): what its page shows, or nothing.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockApi = {myDownloads: jest.fn(), state: jest.fn(() => Promise.resolve({progress: {}}))};
jest.mock('../../src/api', () => ({api: new Proxy({}, {get: (_, k) => (mockApi as Record<string, unknown>)[k as string]})}));
const mockSocket: Record<string, (d: object) => void> = {};
jest.mock('../../src/realtime', () => ({onMessage: (type: string, fn: (d: object) => void) => ((mockSocket[type] = fn), () => {})}));

import {pageLine} from '../../src/downloadsPage';
import {useDownloadLine} from '../../src/useDownloadLine';

const job = (id: string, over: object = {}) => ({id, mine: true, status: 'downloading', type: 'movie', title: id, at: new Date().toISOString(), ...over});
const here = (id: string) => job(id, {status: 'done', libraryId: id, doneAt: new Date().toISOString()});
let said = '';
function Line() {
  said = useDownloadLine('p1', true, pageLine);
  return null;
}

test('it says nothing before the list was read, and what was news meanwhile is in it', async () => {
  let answer: (list: object[]) => void = () => {};
  mockApi.myDownloads.mockImplementation(() => new Promise(ok => (answer = ok)));
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<Line />);
  });
  await act(async () => mockSocket.download_update({job: here('Heat')}));
  expect(said).toBe('');
  await act(async () => answer([job('Heat'), here('Dune'), here('Alien')]));
  expect(said).toBe('3 ready');
  await act(async () => mockSocket.download_removed({id: 'Dune'}));
  expect(said).toBe('2 ready');
  act(() => r.unmount());
});
