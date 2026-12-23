// A question the server answers slowly, and Back meanwhile: the late answer takes nobody away from where they are
// by then, and opens no panel over a film.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

type Props = Record<string, any>;
jest.mock('react-native', () => ({...jest.requireActual('./rn-stub.js'), ScrollView: 'ScrollView', BackHandler: {addEventListener: () => ({remove: () => {}})}}));
function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Props) => R.createElement(name, p, p.children as never)};
}
jest.mock('../../src/components/Btn', () => mockHost('Btn'));
jest.mock('../../src/components/Line', () => mockHost('Line'));
jest.mock('../../src/components/Focusable', () => mockHost('Focusable'));
jest.mock('../../src/components/NavRail', () => mockHost('NavRail'));
jest.mock('../../src/components/Sheet', () => ({Group: 'Group'}));
jest.mock('../../src/playerOptions', () => ({CueText: 'CueText', useAudioFx: () => null}));
const mockBack: {now: (() => void) | null} = {now: null};
jest.mock('../../src/screens/door', () => ({Ask: mockHost('Ask').default, Tell: mockHost('Tell').default, Door: 'Door', useBack: (fn: () => void) => void (mockBack.now = fn)}));
jest.mock('../../src/screens/GoogleDevice', () => mockHost('GoogleDevice'));
jest.mock('../../src/screens/ChooseSecret', () => ({...mockHost('ChooseSecret'), passwordRules: () => []}));
const mockAnswer: Record<string, (v: unknown) => void> = {};
jest.mock('../../src/api', () => ({
  ApiError: class extends Error {},
  api: {
    resetOptions: () => Promise.resolve({google: false, email: true, admin: true}),
    resetRequest: () => new Promise(yes => (mockAnswer.admin = yes)),
    resetEmail: () => new Promise(yes => (mockAnswer.email = yes)),
    resetStatus: () => new Promise(() => {}),
  },
  artSrc: () => ({src: null}),
  getSession: () => null,
  homeNow: () => null,
}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1', switchProfile: () => {}})}));
jest.mock('@react-navigation/native', () => ({useIsFocused: () => true, useFocusEffect: () => {}}));
jest.mock('../../src/focus', () => ({useFocusFallback: () => {}}));
jest.mock('../../src/homeScreen', () => ({}));
jest.mock('../../src/navSection', () => ({useMe: () => null, useNewUnseen: () => false}));
jest.mock('../../src/navigation', () => ({}));
const mockPanel = jest.fn();
jest.mock('../../src/overlay', () => ({openUpdate: (u: unknown) => mockPanel(u)}));
jest.mock('../../src/perfTier', () => ({isLite: () => false}));
jest.mock('../../src/remote/identity', () => ({systemName: () => Promise.resolve('TV'), TV_NAMES: []}));
jest.mock('../../src/remote/useTvName', () => ({useTvName: () => 'TV'}));
jest.mock('../../src/settings', () => ({ANY_LANG: {}, BEHIND: [], COLOURS: [], LANGS: [], SIZES: [], useHouse: () => null, usePrefs: () => ({prefs: {}, save: () => {}})}));
jest.mock('../../src/storage', () => ({}));
const mockToast = jest.fn();
jest.mock('../../src/toast', () => ({showToast: (t: string) => mockToast(t)}));
jest.mock('../../src/update', () => ({APP_VERSION: '6.0.1', checkForUpdate: () => new Promise(yes => (mockAnswer.update = yes))}));
jest.mock('../../src/useDownloadLine', () => ({useDownloadLine: () => ''}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));

import Reset from '../../src/screens/Reset';
import Settings from '../../src/screens/Settings';

let r: TestRenderer.ReactTestRenderer;
const show = (page: React.ReactElement) => act(async () => void (r = TestRenderer.create(page)));
const find = (what: string, label: string) => r.root.findAll(n => (n.type as unknown) === what && String(n.props.accessibilityLabel || n.props.label).startsWith(label))[0].props;
const say = (name: string, v: unknown) => act(async () => mockAnswer[name](v));
const title = () => r.root.findAll(n => (n.type as unknown) === 'Ask' || (n.type as unknown) === 'Tell')[0].props.title;
afterEach(async () => act(async () => r.unmount()));

describe('a forgotten password', () => {
  beforeEach(async () => {
    await show(<Reset admin="Elia" googleDevice={false} who="" onSignedIn={() => {}} onExit={() => {}} />);
    await act(async () => find('Ask', 'Username').onGo('dna')); // (mistyped)
    expect(title()).toBe('Forgot your password?');
  });

  test.each([
    ['Ask Elia', 'admin', {ticket: 't'}, 'Elia has your message'],
    ['Email me a link', 'email', {}, 'Check your email'],
  ])('%s', async (line, call, answer, then) => {
    await act(async () => void find('Line', line).onPress());
    await say(call, answer);
    expect(title()).toBe(then);
  });

  test.each([
    ['Ask Elia', 'admin', {ticket: 't'}],
    ['Email me a link', 'email', {}],
  ])('%s, and Back before the answer: one types the name again in peace, and asks again', async (line, call, answer) => {
    await act(async () => void find('Line', line).onPress());
    await act(async () => mockBack.now!());
    const late = mockAnswer[call];
    expect(find('Ask', 'Username').go).toBe('Continue');
    await act(async () => find('Ask', 'Username').onGo('dan'));
    await act(async () => void find('Line', line).onPress());
    await act(async () => late(answer));
    expect(title()).toBe('Forgot your password?');
    await say(call, answer);
    expect(title()).not.toBe('Forgot your password?');
  });
});

describe('Settings, "Look for a newer one"', () => {
  const front = {is: true};
  const newer = {version: '6.0.2', url: ''};
  beforeEach(async () => {
    front.is = true;
    mockPanel.mockClear();
    await show(React.createElement(Settings as React.ComponentType<object>, {navigation: {isFocused: () => front.is}} as object));
    await act(async () => find('Focusable', 'This TV').onFocusChange(true));
    await say('update', null);
    await act(async () => void find('Line', 'Version').onPress());
  });

  test('there is one: its panel', async () => {
    await say('update', newer);
    expect(mockPanel).toHaveBeenCalledWith(newer);
  });

  test('left meanwhile, for another group or another page: no panel comes up over it', async () => {
    await act(async () => find('Focusable', 'Account').onFocusChange(true));
    await say('update', newer);
    expect(mockPanel).not.toHaveBeenCalled();
    await act(async () => find('Focusable', 'This TV').onFocusChange(true));
    await say('update', null);
    await act(async () => void find('Line', 'Version').onPress());
    front.is = false;
    await say('update', newer);
    expect(mockPanel).not.toHaveBeenCalled();
  });
});
