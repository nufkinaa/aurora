// A poster to choose from (src/components/Pic.tsx), when its picture does not come.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
jest.mock('../../src/components/Focusable', () => ({__esModule: true, default: 'Focusable'}));
import {setBaseUrl} from '../../src/api';
import Pic from '../../src/components/Pic';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;

test('it is asked for once more after a breath, and another picture starts anew', () => {
  jest.useFakeTimers();
  setBaseUrl('http://h:4000');
  const pic = (uri: string) => <Pic title="Silo" uri={uri} width={132} onPress={() => {}} />;
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(pic('/img/a'));
  });
  const image = () => r.root.find(n => (n.type as unknown) === 'Image').props;
  const at = (path: string) => expect(image().source.uri).toBe(`http://h:4000${path}`);
  const wait = (ms: number) => act(() => jest.advanceTimersByTime(ms));
  at('/img/a?w=360');
  act(() => image().onError());
  wait(1499);
  at('/img/a?w=360');
  wait(1);
  at('/img/a?w=360&r=1');
  expect(image().onError).toBeUndefined(); // (its name stays: once is enough)
  act(() => r.update(pic('/img/b')));
  at('/img/b?w=360');
  act(() => image().onError());
  act(() => r.update(pic('/img/c'))); // ("Show me others" while it waits)
  wait(1500);
  at('/img/c?w=360');
  act(() => r.unmount());
  jest.useRealTimers();
});
