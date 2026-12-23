// The phone's first screen on small phones: what is on the picture stays clear of the bar over it, and the white
// button's word is whole.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockSize = {width: 360, height: 640, fontScale: 1};
jest.mock('react-native', () => ({...jest.requireActual('./rn-stub.js'), useWindowDimensions: () => mockSize}));
for (const m of ['Tap', 'Track', 'Rise', 'Icon']) jest.doMock(`../../src/phone/ui/${m}`, () => ({__esModule: true, default: m}));
jest.mock('../../src/phone/touch', () => ({fingerOn: () => {}, fingerOff: () => {}}));
jest.mock('../../src/phone/offline/reach', () => ({useRests: () => false}));
jest.mock('../../src/phone/native', () => ({phoneNative: null}));
jest.mock('../../src/phone/ui/Dock', () => ({useDockHeight: () => 84}));
jest.mock('../../src/phone/ui/foot', () => ({useAboveDock: () => 0}));
jest.mock('../../src/phone/ui/sides', () => ({useSides: () => ({out: null})}));

import type {HomeHero} from '../../src/phone/ui/Hero';
const {default: Hero, useHomeHero} = require('../../src/phone/ui/Hero') as typeof import('../../src/phone/ui/Hero');

const room = (width: number, height: number): HomeHero => {
  mockSize = {...mockSize, width, height};
  let r!: HomeHero;
  const Ask = () => ((r = useHomeHero()(true)), null);
  act(() => void TestRenderer.create(<Ask />));
  return r;
};
const words = (low: HomeHero['low'], why: string | null) => {
  let t!: TestRenderer.ReactTestRenderer;
  act(() => void (t = TestRenderer.create(<Hero item={{id: 'x', title: 'Dune', type: 'movie'} as never} height={300} low={low} why={why} facts={['2021', 'Drama']} />)));
  return JSON.stringify(t.toJSON());
};

test('Continue Watching is whole under it, and its words draw closer the smaller the phone', () => {
  expect([room(412, 915), room(390, 844), room(375, 667), room(360, 640)].map(r => r.low)).toEqual([false, false, 'least', 'least']);
  for (const [w, h] of [[412, 915], [390, 844], [375, 700], [360, 640]]) {
    // (its picture is half as high as the card is wide and a little; the heading and the words are 144)
    expect(room(w, h).h).toBeLessThanOrEqual(h - 84 - 144 - 118);
  }
});

test('where there is little height the reason stands in the place of the facts, and never nothing', () => {
  expect(words(false, 'New on Aurora')).toMatch(/New on Aurora.*2021/);
  for (const low of ['low', 'least'] as const) {
    expect(words(low, 'New on Aurora')).not.toContain('2021');
    expect(words(low, null)).toContain('2021');
  }
});
