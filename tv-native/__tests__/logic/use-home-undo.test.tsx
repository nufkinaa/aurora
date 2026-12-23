// "Undo" after "Remove from this row": the title is back under the finger at once, not when a slow server has
// answered; and it goes again, with a word about it, when the server did not take it.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const film = {id: 'f1', type: 'movie', title: 'Here', progress: {position: 600, duration: 1200, updatedAt: 5}};
const other = {id: 'f2', type: 'movie', title: 'There', progress: {position: 60, duration: 1200, updatedAt: 4}};
let mockSave: Promise<unknown>;
const mockSaved = jest.fn(() => mockSave);
const mockToast = jest.fn();
jest.mock('../../src/api', () => ({
  api: {home: async () => mockHome, clearProgress: async () => ({}), saveProgress: (...a: unknown[]) => (mockSaved as (...a: unknown[]) => unknown)(...a)},
  audienceOf: () => 'all',
  getBaseUrl: () => '',
  historyGeneration: () => 1,
  keptHomeText: () => '',
}));
const mockHome = {hero: [], rows: [{id: 'continue', title: 'Continue Watching', items: [film, other]}]};
jest.mock('../../src/householdLive', () => ({noteShown: () => {}, onHouseholdChanged: () => () => {}}));
jest.mock('../../src/homeScreen', () => ({syncHomeScreen: () => {}}));
jest.mock('../../src/homeSnapshot', () => ({markLaunch: () => {}, paintable: () => null, primedSnapshot: () => undefined, saveSnapshot: () => {}, snapshotHome: () => null, whenSnapshot: async () => undefined}));
jest.mock('../../src/realtime', () => ({onMessage: () => () => {}, setHomeOnScreen: () => {}}));
jest.mock('../../src/settle', () => ({whenSettled: () => () => {}}));
jest.mock('../../src/toast', () => ({showToast: (...a: unknown[]) => mockToast(...a)}));
import {useHome} from '../../src/useHome';

let got: ReturnType<typeof useHome>;
const look = {current: () => ({})} as never;
const Page = () => {
  got = useHome('p1', true, look);
  return null;
};
const row = () => got.data!.rows[0].items.map(i => i.id);

test('Undo puts it back at once; a server that says no takes it away again and says so', async () => {
  let no: (e: Error) => void = () => {};
  mockSave = new Promise((_, bad) => (no = bad));
  await act(async () => void TestRenderer.create(<Page />));
  expect(row()).toEqual(['f1', 'f2']);
  await act(async () => got.remove(got.data!.rows[0].items[0], true));
  expect(row()).toEqual(['f2']);
  const [say, , undo] = mockToast.mock.calls[0];
  expect([say, undo.label]).toEqual(['Removed', 'Undo']);

  await act(async () => undo.onPress());
  expect(row()).toEqual(['f1', 'f2']);
  expect(mockSaved.mock.calls[0]).toEqual(['p1', 'f1', 600, 1200, undefined, {undo: true, at: 5}]);

  await act(async () => no(new Error('502')));
  expect(row()).toEqual(['f2']);
  expect(mockToast.mock.calls[1]).toEqual(["Couldn't undo that"]);
});

test('taken away once more before the server had said yes to the Undo: it stays away', async () => {
  let yes: (v: unknown) => void = () => {};
  mockSave = new Promise(done => (yes = done));
  mockToast.mockClear();
  await act(async () => void TestRenderer.create(<Page />));
  await act(async () => got.remove(got.data!.rows[0].items[0], true));
  await act(async () => mockToast.mock.calls[0][2].onPress());
  await act(async () => got.remove(got.data!.rows[0].items[0], true));
  await act(async () => yes({}));
  expect(row()).toEqual(['f2']);
});
