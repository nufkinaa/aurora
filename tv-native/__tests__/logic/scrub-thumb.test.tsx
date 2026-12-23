// The small pictures over the marker (ScrubThumb.tsx): which sheets are fetched and
// decoded ahead, and when.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockAsked: string[] = [];
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  NativeModules: {AuroraArt: {prefetch: async (uri: string) => void mockAsked.push(uri)}},
}));
const mockLow = {is: false};
jest.mock('../../src/perfTier', () => ({isLowRam: () => mockLow.is}));
const answer = {ready: true, v: 1, interval: 10, w: 240, h: 134, cols: 10, rows: 10, count: 600, sheets: ['0', '1', '2', '3', '4', '5']};
import {readScrubIndex} from '../../src/playback/scrubPreview';
import ScrubThumb from '../../src/playback/ScrubThumb';

const index = readScrubIndex(answer)!;
const sources = index.sheets.map(uri => ({uri}));
const asked = () => mockAsked.splice(0).join(' ');

let tree: TestRenderer.ReactTestRenderer;
const draw = async (of: React.ReactElement) => {
  await act(async () => {
    if (tree) tree.update(of);
    else tree = TestRenderer.create(of);
  });
};
beforeEach(() => {
  jest.useFakeTimers();
  tree = undefined as never;
  mockLow.is = false;
  asked();
});
afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
});

describe('the picture under the marker', () => {
  const at = (t: number) => draw(<ScrubThumb index={index} sources={sources} t={t} width={192} />);

  test('a box with little memory has the sheet ready that LEFT held comes to, as it has RIGHT’s', async () => {
    mockLow.is = true;
    await at(3500); // sheet 3
    expect(asked()).toBe('3 4');
    await at(3480);
    expect(asked()).toBe('3 2');
    await at(3300);
    expect(asked()).toBe('');
    await at(2900);
    expect(asked()).toBe('2 1');
  });

  test('the same film again: its sheets are asked for again, memory may have let go of them', async () => {
    await at(3500);
    expect(asked()).toBe('3 4 2');
    act(() => tree.unmount());
    tree = undefined as never;
    await at(3500);
    expect(asked()).toBe('3 4 2');
  });
});
