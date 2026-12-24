// The panels about people: who is in a title, one of them, and who to share a title with. What they say
// when there is nobody, and when the server was not there to ask; and that something in them has the focus.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

type Props = Record<string, any>;
jest.mock('react-native', () => {
  const R = jest.requireActual('react');
  return {
    ...jest.requireActual('./rn-stub.js'),
    ActivityIndicator: 'ActivityIndicator',
    TextInput: 'TextInput',
    // as the real one: at first only so many
    FlatList: (p: Props) => p.data.slice(0, p.initialNumToRender).map((item: unknown, index: number) => R.createElement(R.Fragment, {key: index}, p.renderItem({item, index}))),
  };
});
const mockHost = (name: string) => {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Props) => R.createElement(name, p, p.children), Say: 'Text', Wrong: 'Text', Group: 'Text', LIST_FADE: {}, sheetStyles: {}};
};
jest.mock('../../src/components/Sheet', () => mockHost('Sheet'));
jest.mock('../../src/components/Line', () => mockHost('Line'));
jest.mock('../../src/components/Btn', () => mockHost('Btn'));
jest.mock('../../src/components/Face', () => mockHost('Face'));
jest.mock('../../src/focus', () => ({useFocusFallback: () => {}}));
jest.mock('../../src/overlay', () => ({closeOverlay: () => {}}));
jest.mock('../../src/rootNav', () => ({rootNav: () => ({profileId: 'elia'})}));
jest.mock('../../src/toast', () => ({showToast: () => {}}));
jest.mock('../../src/usage', () => ({track: () => {}}));
jest.mock('../../src/myList', () => ({setMyList: () => {}}));
jest.mock('../../src/householdLive', () => ({householdChanged: () => {}}));
jest.mock('../../src/title/useTitle', () => ({FAILED: 'no'}));
const mockApi: Record<string, jest.Mock> = {xray: jest.fn(), person: jest.fn(), recommendPeople: jest.fn(), household: jest.fn(), householdSent: jest.fn()};
jest.mock('../../src/api', () => ({api: mockApi, artSrc: () => ({src: null}), LIST_ADDED: 'Added'}));

const {PeopleSheet, PersonSheet} = require('../../src/components/People') as typeof import('../../src/components/People');
const refused = (status: number) => Object.assign(new Error('no'), {status});
let r: TestRenderer.ReactTestRenderer;
const show = async (el: React.ReactElement) => {
  await act(async () => {
    r = TestRenderer.create(el);
  });
  await act(async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  });
};
const says = () => r.root.findAll(n => (n.type as unknown) === 'Text').map(n => String(n.props.children));
const none = () => {};
afterEach(() => act(() => r.unmount()));

const AWAY = "That didn't load. Try again in a moment.";
test('who is in this: a server that was not there to ask is not "nobody is known"', async () => {
  mockApi.xray.mockRejectedValue(refused(502));
  await show(<PeopleSheet query={{itemId: 'a'} as never} title="Alpha" onClose={none} />);
  expect(says()).toEqual([AWAY]);
  act(() => r.unmount());
  mockApi.xray.mockResolvedValue({error: 'no IMDb id for this title'});
  await show(<PeopleSheet query={{itemId: 'a'} as never} title="Alpha" onClose={none} />);
  expect(says()).toEqual(['Nobody is known for this one yet.']);
});

test('one person: the titles that were still looked up come after the rest, and nothing that is there moves', async () => {
  const film = (key: string, title: string) => ({key, imdbId: key, title, type: 'movie', dept: 'acting', role: 'Anna'});
  const [a, b, c, d] = ['Alpha', 'Beta', 'Gamma', 'Delta'].map(t => film(t[0], t));
  mockApi.person.mockResolvedValueOnce({name: 'Dana', partial: true, credits: [b, d]}).mockResolvedValueOnce({name: 'Dana', born: '1970-01-01', credits: [a, b, c, d]});
  const lines = () => r.root.findAll(n => (n.type as unknown) === 'Line').map(n => n.props.label);
  jest.useFakeTimers();
  try {
    await show(<PersonSheet who={{name: 'Dana', role: null, photo: null, id: null} as never} onClose={none} />);
    expect(lines()).toEqual(['Beta', 'Delta']);
    await act(async () => jest.advanceTimersByTime(2700));
    await act(async () => {
      for (let i = 0; i < 12; i++) await Promise.resolve();
    });
    expect(mockApi.person).toHaveBeenCalledTimes(2);
    expect(lines()).toEqual(['Beta', 'Delta', 'Alpha', 'Gamma']);
  } finally {
    jest.useRealTimers();
  }
});

test('one person: somebody nobody knows is not a matter of trying again', async () => {
  mockApi.person.mockRejectedValue(refused(404));
  await show(<PersonSheet who={{name: 'Dana', role: null, photo: null, id: null} as never} onClose={none} />);
  expect(says()).toContain('No titles are known yet.');
  expect(says()).not.toContain(AWAY);
  act(() => r.unmount());
  mockApi.person.mockRejectedValue(refused(502));
  await show(<PersonSheet who={{name: 'Dana', role: null, photo: null, id: null} as never} onClose={none} />);
  expect(says()).toContain(AWAY);
});
