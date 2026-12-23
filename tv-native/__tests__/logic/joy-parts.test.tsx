// The canvas every screen reads its size from (src/canvas.tsx) and the drawn faces (src/character.tsx):
// what they cost while nothing changes.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockAsked = {n: 0, calm: false};
const mockWindow = {width: 1080, height: 607.5};
jest.mock('react-native', () => {
  const rn = jest.requireActual('./rn-stub.js');
  return {
    ...rn,
    useWindowDimensions: () => ({...mockWindow}),
    Image: Object.assign(() => null, {resolveAssetSource: (a: unknown) => ({uri: String(a)})}),
    AccessibilityInfo: {isReduceMotionEnabled: () => (mockAsked.n++, Promise.resolve(mockAsked.calm))},
  };
});
jest.mock('../../src/perfTier', () => ({isLite: () => false}));
import {TvCanvas, useCanvas} from '../../src/canvas';
import CharacterPic from '../../src/character';
import {FACES} from '../../src/faceList';

test('what reads the canvas is drawn once, however often its parent is', () => {
  let drawn = 0;
  let seen: unknown;
  const Reader = React.memo(() => {
    drawn++;
    seen = useCanvas();
    return null;
  });
  let r!: TestRenderer.ReactTestRenderer;
  const app = () => (
    <TvCanvas>
      <Reader />
    </TvCanvas>
  );
  act(() => void (r = TestRenderer.create(app())));
  for (let i = 0; i < 5; i++) act(() => r.update(app()));
  expect(drawn).toBe(1);
  expect(seen).toEqual({width: 1080, height: 607.5, scale: 1});
  // a panel that changed its size
  mockWindow.width = 1920;
  mockWindow.height = 1080;
  act(() => r.update(app()));
  expect(seen).toEqual({width: 1080, height: 608, scale: 1920 / 1080});
  expect(drawn).toBe(2);
});

test('a page of faces asks the system nothing; one that is alive asks once, and stands still when it may not move', async () => {
  let r!: TestRenderer.ReactTestRenderer;
  const show = (el: React.ReactElement) => act(async () => void (r = TestRenderer.create(el)));
  await show(<>{FACES.map(f => <CharacterPic key={f.id} of={f} size={96} />)}</>);
  expect(FACES.length).toBeGreaterThan(20);
  expect(mockAsked.n).toBe(0);
  await show(<CharacterPic of={FACES[0]} size={96} alive />);
  expect(mockAsked.n).toBe(1);
  expect(r.root.findAll(n => (n.type as unknown) === 'Animated.Image')).toHaveLength(1);
  mockAsked.calm = true;
  await show(<CharacterPic of={FACES[0]} size={96} alive />);
  expect(r.root.findAll(n => (n.type as unknown) === 'Animated.Image')).toHaveLength(0);
});
