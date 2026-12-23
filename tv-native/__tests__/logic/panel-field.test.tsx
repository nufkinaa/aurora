// The keyboard's own key ("Search", "Go") takes the focus off a field, and Android gives it to the first
// thing it finds: the page behind the panel. In "Add a title" the arrows then moved among the cards of
// Choose together, and OK pressed them, with the panel still open.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  TextInput: 'TextInput',
  ScrollView: 'ScrollView',
  BackHandler: {addEventListener: () => ({remove: () => {}})},
}));
jest.mock('@react-navigation/native', () => ({NavigationContext: jest.requireActual('react').createContext(null)}));
jest.mock('../../src/api', () => ({artSrc: () => ({src: null})}));
jest.mock('../../src/components/Line', () => 'Line');
jest.mock('../../src/groupPickApi', () => ({groupApi: {search: async () => ({results: []})}}));
jest.mock('../../src/toast', () => ({showToast: () => {}}));
jest.mock('../../src/useGroup', () => ({wrongOf: () => ''}));

import {AddSheet} from '../../src/components/GroupSheets';
import {noteFocus} from '../../src/focus';

test('after the keyboard\'s "Search" the remote is in the panel, not on the page behind it', async () => {
  jest.useFakeTimers();
  let on = 'the field';
  // (a guide gives the focus to what had it last)
  const createNodeMock = (e: React.ReactElement) => ((e.type as unknown) === 'TVFocusGuideView' ? {requestTVFocus: () => (on = 'the panel')} : {focus: () => (on = 'the keyboard')});
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => void (r = TestRenderer.create(<AddSheet code="K7MQ" onAdded={() => {}} onClose={() => {}} />, {createNodeMock})));
  const field = r.root.find(n => (n.type as unknown) === 'TextInput').props;
  await act(async () => {
    field.onSubmitEditing?.({});
    field.onBlur({});
    on = 'the page';
    noteFocus({requestTVFocus: () => {}}, false);
    jest.advanceTimersByTime(300);
  });
  expect(on).toBe('the panel');
  act(() => r.unmount());
  jest.useRealTimers();
});
