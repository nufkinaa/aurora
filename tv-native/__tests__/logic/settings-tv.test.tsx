// The TV's Settings (src/screens/Settings.tsx), the way the remote drives it.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

type Props = Record<string, any>;
jest.mock('react-native', () => ({...jest.requireActual('./rn-stub.js'), ScrollView: 'ScrollView', BackHandler: {addEventListener: () => ({remove: () => {}})}}));
function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Props) => R.createElement(name, p, p.children as never)};
}
// The focus as Android keeps it: a press moves it at once, JS hears of it later; and what asks for it with
// `hasTVPreferredFocus` takes it the first time it asks (AuroraFocusableView.kt setPreferredFocus).
const mockFocus = {on: ''};
jest.mock('../../src/components/Focusable', () => {
  const R = jest.requireActual('react');
  return {
    __esModule: true,
    default: (p: Props) => {
      const asked = R.useRef(false);
      R.useLayoutEffect(() => {
        if (!p.hasTVPreferredFocus || asked.current) return;
        asked.current = true;
        mockFocus.on = p.accessibilityLabel.split(',')[0];
      }, [p.hasTVPreferredFocus]); // eslint-disable-line react-hooks/exhaustive-deps
      return R.createElement('Focusable', p);
    },
  };
});
jest.mock('../../src/components/NavRail', () => mockHost('NavRail'));
jest.mock('../../src/components/Icon', () => mockHost('Icon'));
jest.mock('../../src/components/Sheet', () => ({Group: mockHost('Group').default}));
jest.mock('../../src/playerOptions', () => ({CueText: mockHost('CueText').default, useAudioFx: () => null}));
// The household, as the server holds it.
let house: {on: boolean; muted: string[]};
const mockHouse = () => ({on: house.on, people: ['Dana', 'Noa', 'Omer'].map(name => ({id: name.toLowerCase(), name, muted: house.muted.includes(name.toLowerCase())}))});
const mockApi = {
  profiles: jest.fn(() => Promise.resolve([{id: 'p1', prefs: {}}])),
  updateProfile: jest.fn((_: string, f: object) => Promise.resolve({id: 'p1', ...f})),
  householdSettings: jest.fn(async () => mockHouse()),
  setHouseholdSettings: jest.fn(async (_: string, b: {on?: boolean; muted?: string[]}) => {
    if (b.on !== undefined) house.on = b.on;
    if (b.muted) house.muted = b.muted;
    return mockHouse();
  }),
  logout: jest.fn(),
  shelf: jest.fn(() => Promise.resolve([{id: 'm9', type: 'movie', title: 'Another', imdbId: 'tt9'}])),
};
const mockSession = jest.fn();
const HOME = {hero: [], rows: [{id: 'continue', title: '', items: [{id: 'e1', title: 'An episode', imdbId: 'tt3'}, {id: 'm1', type: 'movie', title: 'Heat', imdbId: 'tt1'}]}]};
jest.mock('../../src/api', () => ({
  api: new Proxy({}, {get: (_, k) => mockApi[k as 'profiles']}),
  artSrc: (u?: string) => ({src: u ? {uri: u} : null}),
  getBaseUrl: () => 'http://aurora.test',
  getSession: () => 'a session',
  setSession: (s: unknown) => mockSession(s),
  homeNow: () => HOME,
  forgetMemo: jest.fn(),
}));
const mockSwitch = jest.fn();
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1', switchProfile: mockSwitch})}));
jest.mock('@react-navigation/native', () => ({useIsFocused: () => true, useFocusEffect: (fn: () => void) => jest.requireActual('react').useEffect(fn, [fn])}));
jest.mock('../../src/focus', () => ({useFocusFallback: () => {}}));
jest.mock('../../src/homeScreen', () => ({askNotificationPermission: () => Promise.resolve(true), setDownloadNotices: jest.fn()}));
jest.mock('../../src/navSection', () => ({useMe: () => ({id: 'p1', name: 'Dana'}), useNewUnseen: () => false}));
const mockAsk = jest.fn();
const mockChoose = jest.fn();
jest.mock('../../src/overlay', () => ({openActions: (o: unknown) => mockAsk(o), openChoose: (o: unknown) => mockChoose(o), openJoinParty: jest.fn(), openReport: jest.fn(), openUpdate: jest.fn()}));
jest.mock('../../src/perfTier', () => ({isLite: () => false}));
jest.mock('../../src/remote/identity', () => ({setTvName: jest.fn(), systemName: () => Promise.resolve('TV'), TV_NAMES: []}));
jest.mock('../../src/remote/useTvName', () => ({useTvName: () => 'TV'}));
jest.mock('../../src/telemetry', () => ({cleanExit: jest.fn(), reportError: jest.fn(), tmValue: jest.fn(), updateOffered: jest.fn()}));
const mockToast = jest.fn();
jest.mock('../../src/toast', () => ({showToast: (s: string) => mockToast(s)}));
jest.mock('../../src/usage', () => ({setUsageEnabled: jest.fn()}));
jest.mock('../../src/useDownloadLine', () => ({useDownloadLine: () => ''}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));

import {hear, householdChanged} from '../../src/householdLive';
import Settings from '../../src/screens/Settings';
import {_personInternals, enterPerson} from '../../src/personSync';
import {APP_VERSION} from '../../src/update';

let r: TestRenderer.ReactTestRenderer;
const all = (name: string) => r.root.findAll(n => (n.type as unknown) === name).map(n => n.props as Props);
const at = (label: string) => all('Focusable').find(p => p.accessibilityLabel.split(',')[0] === label)!;
const rest = (group: string) => act(async () => at(group).onFocusChange(true));
const press = (label: string) => act(async () => at(label).onPress());

beforeEach(async () => {
  jest.clearAllMocks();
  house = {on: true, muted: ['dana', 'noa']};
  _personInternals.reset();
  enterPerson('p1');
  await act(async () => {
    r = TestRenderer.create(React.createElement(Settings as React.ComponentType<object>, {navigation: {push: jest.fn(), navigate: jest.fn()}} as object));
  });
});
afterEach(async () => {
  await act(async () => r.unmount());
});

test('the page comes with the focus on its first group', () => {
  expect(mockFocus.on).toBe('Account');
});

test('two quick presses down stay on the second one: a group that opens does not take the focus back', async () => {
  mockFocus.on = 'Subtitles'; // (both presses are done before JS hears of the first)
  await rest('Watching');
  expect(mockFocus.on).toBe('Subtitles');
  await rest('Subtitles');
  expect(at('Start with subtitles on')).toBeTruthy();
});

test('signing out does not wait for a server that does not answer', async () => {
  mockApi.logout.mockReturnValue(new Promise(() => {}));
  await press('Sign out on this TV');
  await act(async () => mockAsk.mock.calls[0][0].items[0].onPress());
  expect(mockApi.logout).toHaveBeenCalled();
  expect(mockSession).toHaveBeenCalledWith(null);
  expect(mockSwitch).toHaveBeenCalled();
});

test('the sample stands on a picture of what Home holds: no list of every movie is read for it', async () => {
  await rest('Subtitles');
  expect(all('Image').map(p => p.source.uri)).toEqual(['https://images.metahub.space/background/medium/tt1/img']);
  expect(mockApi.shelf).not.toHaveBeenCalled();
});

describe('looking for a newer version', () => {
  const answers = (fetched: () => Promise<unknown>) => {
    globalThis.fetch = jest.fn(fetched) as never;
  };
  const looked = async () => {
    await rest('This TV');
    await press(`Version ${APP_VERSION}`);
    return mockToast.mock.calls.map(c => c[0]);
  };
  test('a server that does not answer, or cannot, is not the newest version', async () => {
    answers(() => Promise.reject(new Error('down')));
    expect(await looked()).toEqual(["Can't reach Aurora. Check your connection and try again."]);
    answers(() => Promise.resolve({ok: false, status: 502}));
    expect(await looked()).toHaveLength(2);
    expect(mockToast).not.toHaveBeenCalledWith('You have the newest version');
  });
  test('the newest is the newest', async () => {
    answers(() => Promise.resolve({ok: true, json: () => Promise.resolve({versionName: APP_VERSION})}));
    expect(await looked()).toEqual(['You have the newest version']);
  });
});

test('one press that is two settings is one write to the profile', async () => {
  await rest('This TV');
  await press('Automatic picture and sound');
  await press('Surround sound');
  await press("Match the movie's frame rate");
  mockApi.updateProfile.mockClear();
  await press('Automatic picture and sound');
  expect(mockApi.updateProfile.mock.calls).toEqual([['p1', {prefs: {matchFrameRate: 'auto', surround: 'auto'}}]]);
});

describe('people who recommend to you', () => {
  const says = (label: string) => at(label).accessibilityLabel;
  test('somebody muted from a card while Settings waits underneath is among the muted, and stays so', async () => {
    await rest('Watching');
    expect(says('People you muted')).toBe('People you muted, 2');
    await act(async () => hear('p1', 'omer', false)); // ("What you recommended" is open over it, and a card's menu over that)
    expect(says('People you muted')).toBe('People you muted, 3');
    await press('People you muted');
    await act(async () => mockChoose.mock.calls[0][0].onPick('noa'));
    expect(house.muted).toEqual(['dana', 'omer']);
    expect(says('People you muted')).toBe('People you muted, 2');
  });

  test('the server was starting again as Settings opened: the switch comes when it is back', async () => {
    await act(async () => r.unmount());
    mockApi.householdSettings.mockRejectedValueOnce(new Error('down'));
    await act(async () => {
      r = TestRenderer.create(React.createElement(Settings as React.ComponentType<object>, {navigation: {push: jest.fn(), navigate: jest.fn()}} as object));
    });
    await rest('Watching');
    expect(at('Let people recommend to you')).toBeUndefined();
    await act(async () => householdChanged());
    expect(says('Let people recommend to you')).toContain('On');
  });

  test('what could not be saved goes back to what the server holds', async () => {
    await rest('Watching');
    mockApi.setHouseholdSettings.mockRejectedValueOnce(new Error('down'));
    await press('Let people recommend to you');
    expect(mockToast).toHaveBeenCalledWith("Couldn't save that. Try again.");
    expect(says('Let people recommend to you')).toContain('On');
    await press('Let people recommend to you');
    expect(house.on).toBe(false);
    expect(says('Let people recommend to you')).toContain('Off');
  });
});
