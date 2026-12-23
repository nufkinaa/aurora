// The small pictures over the marker (ScrubThumb.tsx, parts/pictures.ts): which sheets are fetched and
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
jest.mock('../../src/api', () => ({api: {scrubIndex: async () => answer}, imgSrc: (uri: string) => ({uri})}));
import {usePictures} from '../../src/playback/parts/pictures';
import {readScrubIndex} from '../../src/playback/scrubPreview';
import ScrubThumb from '../../src/playback/ScrubThumb';
import type {Session} from '../../src/playback/session';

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

describe('ahead of the first press', () => {
  const Host = ({p}: {p: Session}) => {
    usePictures(p);
    return null;
  };
  const film = () => {
    const p = {id: 'f1', cur: 0, stream: undefined, lowRam: false, s: {item: {id: 'f1'}, controls: false, pics: null, pictured: false}} as unknown as Session;
    p.set = patch => void (p.s = {...p.s, ...patch});
    return p;
  };

  test('a film that goes on at 50 minutes: those round that place, once the picture is there, and never those of its beginning', async () => {
    const p = film();
    await draw(<Host p={p} />);
    await draw(<Host p={p} />);
    expect(p.s.pics?.index.count).toBe(600);
    expect(asked()).toBe(''); // (the start has better things to do)
    p.cur = 3000;
    p.set({pictured: true});
    await draw(<Host p={p} />);
    expect(asked()).toBe('3 4 2');
  });

  test('and those further on as it plays', async () => {
    const p = film();
    p.set({pictured: true});
    await draw(<Host p={p} />);
    await draw(<Host p={p} />);
    expect(asked()).toBe('0 1 2');
    p.cur = 2100;
    await act(async () => void jest.advanceTimersByTime(5 * 60000));
    expect(asked()).toBe('2 3 1');
  });
});
