// The number that rolls in (src/play/Odometer.tsx): one wheel per digit, and calm is the plain number.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// Animations that are started and stay "running" (the shared stub ends them at
// once, which would take a burst off the screen before it can be looked at).
const mockRuns: Array<{to: number; ms: number; done?: (r: {finished: boolean}) => void}> = [];
jest.mock('react-native', () => {
  const rn = jest.requireActual('./rn-stub.js');
  return {
    ...rn,
    Animated: {
      ...rn.Animated,
      timing: (_v: unknown, cfg: {toValue: number; duration: number}) => {
        const run: {to: number; ms: number; done?: (r: {finished: boolean}) => void} = {to: cfg.toValue, ms: cfg.duration};
        return {
          start: (cb?: (r: {finished: boolean}) => void) => {
            run.done = cb;
            mockRuns.push(run);
          },
          stop: () => {},
        };
      },
      parallel: (list: Array<{start: () => void}>) => ({start: () => list.forEach(a => a.start()), stop: () => {}}),
      sequence: (list: Array<{start: () => void}>) => ({start: () => list.forEach(a => a.start()), stop: () => {}}),
    },
  };
});
const mockLite = {on: false};
jest.mock('../../src/perfTier', () => ({isLite: () => mockLite.on}));
import Odometer from '../../src/play/Odometer';

type Node = TestRenderer.ReactTestInstance;
const mount = (el: React.ReactElement) => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(el);
  });
  return r;
};
const all = (r: TestRenderer.ReactTestRenderer, type: string): Node[] => r.root.findAll(n => (n.type as unknown) === type);
const texts = (r: TestRenderer.ReactTestRenderer) =>
  r.root
    .findAll(n => (n.type as unknown) === 'Text')
    .map(n => n.children.filter(c => typeof c === 'string').join(''))
    .filter(Boolean);

beforeEach(() => {
  mockRuns.length = 0;
  mockLite.on = false;
});

describe('Odometer', () => {
  it('one wheel per digit, the rest stands still; calm is the plain number', () => {
    const r = mount(<Odometer text="1,284" />);
    expect(all(r, 'Animated.View')).toHaveLength(4);
    expect(texts(r)).toContain(',');
    expect(mockRuns).toHaveLength(4);
    const still = mount(<Odometer text="1,284" calm />);
    expect(texts(still)).toEqual(['1,284']);
    expect(all(still, 'Animated.View')).toHaveLength(0);
    expect(mockRuns).toHaveLength(4);
  });

  it('every wheel ends on its own digit', () => {
    const r = mount(<Odometer text="907" />);
    const last = all(r, 'Animated.View').map(w => {
      const col = w.findAll(n => (n.type as unknown) === 'Text');
      return col[col.length - 1].children.join('');
    });
    expect(last).toEqual(['9', '0', '7']);
  });
});
