// A page is drawn again for every answer that comes: its words, lines and buttons are not, unless
// something they show has changed. What they do is always what the page means now.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockDrawn: string[] = [];
jest.mock('../../src/components/Focusable', () => {
  const R = jest.requireActual('react');
  return {
    __esModule: true,
    default: (p: Record<string, unknown>) => {
      mockDrawn.push(String(p.accessibilityLabel));
      return R.createElement('Focusable', p);
    },
  };
});
jest.mock('react-native', () => ({...jest.requireActual('react-native'), ScrollView: 'ScrollView'}));
jest.mock('../../src/trail', () => ({trail: () => {}}));
import Btn from '../../src/components/Btn';
import Line from '../../src/components/Line';
import Words from '../../src/components/Words';

const did: string[] = [];
let page: TestRenderer.ReactTestRenderer;
const Page = ({n, on = '2', value = 'Off'}: {n: number; on?: string; value?: string}) => (
  <>
    <Words words={['1', '2', '3'].map(id => ({id, label: `Season ${id}`}))} on={on} onPick={id => did.push(`${id} at ${n}`)} inset={84} />
    <Line label="Speed" value={value} onPress={() => did.push(`speed at ${n}`)} />
    <Btn label="Play" uiId="play" onPress={() => did.push(`play at ${n}`)} />
  </>
);
const draw = (el: React.ReactElement) => {
  mockDrawn.length = 0;
  act(() => (page ? page.update(el) : void (page = TestRenderer.create(el))));
  return [...new Set(mockDrawn)];
};
const press = (label: string) => act(() => page.root.findAll(n => (n.type as unknown) === 'Focusable' && n.props.accessibilityLabel === label)[0].props.onPress());

test('only what changed is drawn again, and a press does what the page means now', () => {
  expect(draw(<Page n={1} />)).toHaveLength(5);
  expect(draw(<Page n={2} />)).toEqual([]);
  ['Season 3', 'Speed, Off', 'Play'].forEach(press);
  expect(did).toEqual(['3 at 2', 'speed at 2', 'play at 2']);
  expect(draw(<Page n={3} on="3" />)).toEqual(['Season 2', 'Season 3, chosen']);
  expect(draw(<Page n={4} on="3" value="On" />)).toEqual(['Speed, On']);
});
