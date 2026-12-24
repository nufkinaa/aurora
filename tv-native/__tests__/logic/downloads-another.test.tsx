// Downloads: "Choose another" stands in the menu of its line. Its panel comes once that menu has given the
// focus back, so that Back from it ends on the line that was pressed (it ended on the page's first one).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockPhone = false;
jest.mock('../../src/formFactor', () => ({...jest.requireActual('../../src/formFactor'), isPhone: () => mockPhone}));
jest.mock('@react-navigation/native', () => ({NavigationContext: jest.requireActual('react').createContext(null), createNavigationContainerRef: () => ({isReady: () => false})}));

import {noteFocus, noteFocusLost, useKeyTrap} from '../../src/focus';
import {closeOverlay, openActions, useOverlay} from '../../src/overlay';
import {useDownloadActions} from '../../src/useMyDownloads';

type Act = ReturnType<typeof useDownloadActions>;
const job = {id: 'j1', status: 'error', title: 'Dune', replaces: {libraryId: 'f1'}} as never;
let focus = '';
const node = (name: string) => {
  // (Android's word of it comes a little later)
  const it = {requestTVFocus: () => void setTimeout(() => ((focus = name), noteFocus(it, false)), 10)};
  return it;
};
const line = node('the third line');
let acts: Act;
let up: ReturnType<typeof useOverlay>;
const nav = {} as never;
const Page = () => ((acts = useDownloadActions(nav, 'me', {read: async () => {}, drop: () => {}})), null);
const Panel = ({name}: {name: string}) => {
  useKeyTrap(true);
  React.useEffect(() => {
    const first = node(name);
    first.requestTVFocus();
    return () => noteFocusLost(first);
  }, [name]);
  return null;
};
const Panels = () => ((up = useOverlay()), up ? <Panel key={up.kind} name={up.kind} /> : null);
const wait = async () => {
  for (let i = 0; i < 25; i++) await act(async () => jest.advanceTimersByTime(20));
};

test('Back from "Choose another" comes to its line', async () => {
  jest.useFakeTimers();
  await act(async () => void TestRenderer.create(<><Page /><Panels /></>));
  line.requestTVFocus();
  await wait();
  await act(async () => openActions({title: 'Dune', items: []}));
  await wait();
  expect(focus).toBe('actions');
  await act(async () => (closeOverlay(), acts.again(job)!.onPress())); // (as the menu's line does)
  await wait();
  expect([up?.kind, focus]).toEqual(['replace', 'replace']);
  await act(async () => closeOverlay());
  await wait();
  expect(focus).toBe('the third line');
  jest.useRealTimers();
});

test('on the phone it is a button of the page: its sheet is there at once', () => {
  mockPhone = true;
  act(() => void TestRenderer.create(<><Page /><Panels /></>));
  act(() => acts.again(job)!.onPress());
  expect(up?.kind).toBe('replace');
  act(() => closeOverlay());
});
