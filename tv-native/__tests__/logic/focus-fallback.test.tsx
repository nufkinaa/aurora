// Focus is never lost — and never handed to a screen that is covered. Opening Settings from
// the rail unmounts the rail's row; Home, still mounted underneath, used to be asked for focus
// and took the one lit ring from the chip the viewer was really on (Mi TV, 2026-12-11).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => ({useTVEventHandler: () => {}, TextInput: 'TextInput'}));
jest.mock('../../src/components/Sheet', () => ({sheetStyles: {}, PanelFocus: require('react').createContext(() => {})}));
jest.mock('../../src/theme', () => ({__esModule: true, default: {colors: {}}}));
jest.mock('@react-navigation/native', () => ({NavigationContext: require('react').createContext(null)}));
jest.mock('../../src/settle', () => ({noteMove: () => {}}));

import {NavigationContext} from '@react-navigation/native';
import Field from '../../src/components/Field';
import {atLeftEdge, captureFocus, noteFocus, noteFocusLost, useFocusFallback, useKeyTrap} from '../../src/focus';

const Ctx = NavigationContext as unknown as React.Context<unknown>;
const node = () => ({requestTVFocus: jest.fn()});
function Screen({target}: {target: {requestTVFocus: () => void}}) {
  const ref = React.useRef(target);
  useFocusFallback(ref);
  return null;
}
const nav = (focused: {on: boolean; blur?: () => void}) => ({
  isFocused: () => focused.on,
  addListener: (what: string, fn: () => void) => {
    if (what === 'blur') focused.blur = fn;
    return () => {};
  },
});

let tree: TestRenderer.ReactTestRenderer | null = null;
const show = (el: React.ReactElement) => act(() => {
  tree = TestRenderer.create(el);
});
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  act(() => tree?.unmount());
  jest.useRealTimers();
});
const lose = () => {
  const gone = node();
  noteFocus(gone, false);
  noteFocusLost(gone);
  jest.advanceTimersByTime(200);
};

it('the screen on top gets focus back; a covered one never does', () => {
  const home = node();
  const homeOn = {on: true};
  show(<Ctx.Provider value={nav(homeOn)}><Screen target={home} /></Ctx.Provider>);
  lose();
  expect(home.requestTVFocus).toHaveBeenCalledTimes(1);
  homeOn.on = false; // Settings was pushed over it; Home stays mounted
  lose();
  expect(home.requestTVFocus).toHaveBeenCalledTimes(1);
});

it('a covered screen is skipped, not the end of the search', () => {
  const home = node();
  const top = node();
  show(
    <>
      <Ctx.Provider value={nav({on: true})}><Screen target={top} /></Ctx.Provider>
      <Ctx.Provider value={nav({on: false})}><Screen target={home} /></Ctx.Provider>
    </>,
  );
  lose();
  expect(top.requestTVFocus).toHaveBeenCalledTimes(1);
  expect(home.requestTVFocus).not.toHaveBeenCalled();
});

// Back from the player: the system's own restore came later than the wait, and the first button took focus.
describe('a page that was covered', () => {
  const cover = () => {
    const button = node();
    const card = node();
    const on: {on: boolean; blur?: () => void} = {on: true};
    show(<Ctx.Provider value={nav(on)}><Screen target={button} /></Ctx.Provider>);
    noteFocus(card, false);
    on.on = false;
    on.blur!();
    const player = node();
    noteFocus(player, false);
    on.on = true;
    return {button, card, player};
  };

  it('has focus go back to where it was', () => {
    const {button, card, player} = cover();
    card.requestTVFocus.mockImplementation(() => noteFocus(card, false));
    noteFocusLost(player);
    jest.advanceTimersByTime(500);
    expect(card.requestTVFocus).toHaveBeenCalledTimes(1);
    expect(button.requestTVFocus).not.toHaveBeenCalled();
  });

  // Hold OK on a card, Details, Back: Home stood at its top.
  it('has it go back to the card whose sheet opened the other page', () => {
    const Sheet = () => (useKeyTrap(true), null);
    const button = node();
    const card = node();
    const line = node();
    const on: {on: boolean; blur?: () => void} = {on: true};
    const at = (sheet: boolean) => <><Ctx.Provider value={nav(on)}><Screen target={button} /></Ctx.Provider>{sheet ? <Sheet /> : null}</>;
    noteFocus(card, false);
    show(at(true));
    noteFocus(line, false);
    // "Details": the sheet goes and the page is left in one breath; Android's word of the card comes later, or never
    act(() => tree!.update(at(false)));
    noteFocusLost(line);
    expect(card.requestTVFocus).toHaveBeenCalledTimes(1);
    on.on = false;
    on.blur!();
    const player = node();
    noteFocus(player, false);
    on.on = true;
    card.requestTVFocus.mockImplementation(() => noteFocus(card, false));
    noteFocusLost(player);
    jest.advanceTimersByTime(500);
    expect(card.requestTVFocus).toHaveBeenCalledTimes(2);
    expect(button.requestTVFocus).not.toHaveBeenCalled();
  });

  it('gives it to its first button when that is gone', () => {
    const {button, card, player} = cover();
    noteFocusLost(player);
    jest.advanceTimersByTime(500);
    expect(card.requestTVFocus).toHaveBeenCalledTimes(1);
    expect(button.requestTVFocus).toHaveBeenCalledTimes(1);
  });

  it('forgets the old place once focus has moved there', () => {
    const {button, card, player} = cover();
    noteFocusLost(player);
    noteFocus(card, false); // the system was in time
    lose();
    expect(card.requestTVFocus).not.toHaveBeenCalled();
    expect(button.requestTVFocus).toHaveBeenCalledTimes(1);
  });
});

it('outside the navigator (the profile gate, a sheet) it always counts', () => {
  const gate = node();
  show(<Screen target={gate} />);
  lose();
  expect(gate.requestTVFocus).toHaveBeenCalledTimes(1);
});

// The profile wall: the face that was pressed goes, the password's field comes with the keyboard, and the
// field's own focus event can take longer than the wait.
it('a field that has just come keeps the focus, before Android has said so', () => {
  const signIn = node();
  const face = node();
  noteFocus(face, false);
  noteFocusLost(face);
  show(<><Screen target={signIn} /><Field /></>);
  jest.advanceTimersByTime(400);
  expect(signIn.requestTVFocus).not.toHaveBeenCalled();
});

it("LEFT in the search field is the menu's, which gives the focus to the button beside it (the field would open the keyboard); a field in a sheet keeps LEFT", () => {
  const speak = node();
  show(<Field beside={{current: speak}} />);
  expect(atLeftEdge()).toBe(true);
  captureFocus()();
  expect(speak.requestTVFocus).toHaveBeenCalledTimes(1);
  act(() => tree?.unmount());
  show(<Field />);
  expect(atLeftEdge()).toBe(false);
});

// "Type somebody else's code", then Back: the panel had taken its own field for what opened it.
it('a panel with a text field gives the focus back to what opened it', () => {
  const Panel = () => {
    useKeyTrap(true);
    return <Field />;
  };
  const opener = node();
  noteFocus(opener, false);
  show(<Panel />);
  act(() => tree!.unmount());
  tree = null;
  expect(opener.requestTVFocus).toHaveBeenCalledTimes(1);
});
