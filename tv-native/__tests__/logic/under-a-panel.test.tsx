// A page that fills up while a panel is over it (an update is offered on a Home that still loads, the filters
// of a list that cannot be read): the focus stays in the panel. Android gives it to whatever asks for it as it
// comes on, and OK then pressed a button of the page underneath.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('../../src/components/Btn', () => {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement('Btn', p)};
});
jest.mock('../../src/components/Ends', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/HeroTrailer', () => ({HeroFilm: () => null, useFilm: () => null}));
jest.mock('@react-navigation/native', () => ({NavigationContext: jest.requireActual('react').createContext(null), createNavigationContainerRef: () => ({isReady: () => false})}));

import {NavigationContext} from '@react-navigation/native';
import {HeroWords} from '../../src/components/HomeHero';
import {ErrorState} from '../../src/components/States';
import {useKeyTrap} from '../../src/focus';
import {makeLead} from '../../src/lead';

const Panel = () => (useKeyTrap(true), null);
const lead = makeLead();
lead.set({id: 'm1', type: 'movie', title: 'Arrival'});
const words = {lead, film: null as never, playRef: null, opens: () => true, onPlay: () => {}, onPage: () => {}, onMore: () => {}, onFocus: () => {}, parties: [], onJoin: () => {}};
const wall = <ErrorState message="Can't reach Aurora" onAction={() => {}} />;
const home = <HeroWords {...(words as unknown as React.ComponentProps<typeof HeroWords>)} />;

const show = (page: React.ReactElement, panel: boolean) => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => void (r = TestRenderer.create(panel ? <Panel /> : <></>)));
  act(() => r.update(<>{panel ? <Panel key="panel" /> : null}{null}</>));
  act(() => r.update(<>{panel ? <Panel key="panel" /> : null}{page}</>));
  const [first] = r.root.findAll(n => (n.type as unknown) === 'Btn');
  const claims = first.props.hasTVPreferredFocus;
  act(() => r.unmount());
  return claims;
};

test.each([['the wall', wall], ["Home's first button", home]])('%s takes the focus as it comes, but not from under a panel', (_, page) => {
  expect(show(page, false)).toBe(true);
  expect(show(page, true)).toBe(false);
  expect(show(page, false)).toBe(true);
});

test('a page made ahead while a panel is up is not under it: its button takes the focus as it comes on', () => {
  const hidden = {isFocused: () => false, addListener: () => () => {}} as never;
  expect(show(<NavigationContext.Provider value={hidden}>{wall}</NavigationContext.Provider>, true)).toBe(true);
});
