// The TV's door (src/screens): the pages somebody goes through before they are in, as the remote and a phone
// beside it drive them.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

function mockHost(name: string) {
  const R = jest.requireActual('react');
  return (p: object) => R.createElement(name, p);
}
let mockCells = 0; // how often a cell of a list was drawn
type MockList = {data: {id: string}[]; renderItem: (o: {item: unknown; index: number}) => React.ReactElement; ListHeaderComponent?: React.ReactNode};
jest.mock('react-native', () => {
  const RN = jest.requireActual('./rn-stub.js');
  const FlatList = (p: MockList) => [jest.requireActual('react').createElement(jest.requireActual('react').Fragment, {key: 'head'}, p.ListHeaderComponent), ...p.data.map((item, index) => (mockCells++, jest.requireActual('react').cloneElement(p.renderItem({item, index}), {key: item.id})))];
  const Image = Object.assign(mockHost('Image'), {resolveAssetSource: () => ({uri: 'a picture'})});
  return {...RN, Image, FlatList, Animated: {...RN.Animated, FlatList, event: () => undefined}};
});
jest.mock('react-native-svg', () => ({__esModule: true, default: () => null, Path: () => null}));
jest.mock('../../src/screens/door', () => ({
  useBack: () => {},
  Door: ({children}: {children: React.ReactNode}) => children,
  ...Object.fromEntries(['Ask', 'Tell', 'CodePage'].map(n => [n, mockHost(n)])),
}));
jest.mock('../../src/components/Btn', () => ({__esModule: true, default: mockHost('Btn')}));
jest.mock('../../src/components/Line', () => ({__esModule: true, default: mockHost('Line')}));
jest.mock('../../src/components/Words', () => ({__esModule: true, default: mockHost('Words')}));
jest.mock('../../src/components/Icon', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/NavRail', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Page', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Focusable', () => ({__esModule: true, default: mockHost('Focusable')}));
jest.mock('../../src/components/States', () => ({ErrorState: mockHost('ErrorState')}));
jest.mock('../../src/components/Skeleton', () => ({__esModule: true, default: () => null}));
const mockHears = new Set<() => void>();
jest.mock('../../src/realtime', () => ({
  connect: () => {},
  disconnect: () => {},
  onMessage: (type: string, fn: () => void) => {
    if (type === 'welcome') mockHears.add(fn);
    return () => mockHears.delete(fn);
  },
}));
let mockPlayFrom: (profileId: string, ask: {title: string; who: string}) => Promise<string>;
jest.mock('../../src/remote/wall', () => ({startWallTarget: (open: typeof mockPlayFrom) => void (mockPlayFrom = open), stopWallTarget: () => {}}));
let mockMe: object = {avatar: '🐼'};
jest.mock('../../src/navSection', () => ({useMe: () => mockMe, patchMe: () => {}}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
const mockApi: Record<string, jest.Mock> = {};
jest.mock('../../src/api', () => ({
  ...jest.requireActual('../../src/api'),
  getBaseUrl: () => 'http://here',
  api: new Proxy({}, {get: (_t, k: string) => (...a: unknown[]) => mockApi[k](...a)}),
}));

import {ApiError, setBaseUrl} from '../../src/api';
import {ChildChange, onChildModeChanged, own} from '../../src/childMode';
import Face from '../../src/components/Face';
import ChildMode from '../../src/screens/ChildMode';
import NewPassword from '../../src/screens/NewPassword';
import ProfileGate from '../../src/screens/ProfileGate';
import Reset, {ResetScreen} from '../../src/screens/Reset';
import SignIn, {PhoneCode} from '../../src/screens/SignIn';
import YourFace from '../../src/screens/YourFace';
import {loadRecentProfiles} from '../../src/storage';

let tree: TestRenderer.ReactTestRenderer;
const show = (el: React.ReactElement) => act(async () => void (tree = TestRenderer.create(el)));
const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const props = (type: string) => tree.root.findByType(type as never).props;
const button = (label: string, of = tree.root) => of.findAll(n => (n.type as unknown) === 'Btn' && n.props.label === label)[0].props;
const line = (label: string) => tree.root.findAll(n => (n.type as unknown) === 'Line' && n.props.label === label)[0].props;
const no = (status: number, more: object = {}) => Object.assign(new ApiError(status, `${status} /api/x`), more);

beforeEach(() => {
  jest.useFakeTimers();
  mockHears.clear();
  for (const k of Object.keys(mockApi)) delete mockApi[k];
  mockApi.serverInfo = jest.fn(async () => ({}));
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.useRealTimers();
});

describe("the page with this TV's code", () => {
  // the server: a code lives five minutes
  const codes: {code: string; at: number}[] = [];
  let yes = '';
  const done = {current: false};
  const finish = jest.fn(() => void (done.current = true));
  const page = () => <PhoneCode title="" admin="the admin" finish={finish} done={done} children={null} />;
  beforeEach(() => {
    codes.length = 0;
    yes = '';
    done.current = false;
    finish.mockClear();
    mockApi.deviceStart = jest.fn(async () => {
      codes.push({code: `C${codes.length + 1}`, at: Date.now()});
      return {code: `C${codes.length}`, secret: 's', expiresIn: 300, linkPath: `/link?code=C${codes.length}`};
    });
    mockApi.devicePoll = jest.fn(async (code: string) => {
      if (Date.now() - codes.find(c => c.code === code)!.at > 300000) throw no(410);
      return code === yes ? {profile: {id: 'p1'}} : {pending: true};
    });
  });

  test('back from another app after the code had ended: one new code, and the TV listens for it', async () => {
    await show(page());
    // back in front, all that was due comes at once: the question about the old code, and the end of that code
    const poll = mockApi.devicePoll.getMockImplementation()!;
    mockApi.devicePoll.mockImplementation(async (code: string) => {
      if (code !== 'C1' || Date.now() - codes[0].at < 287000) return poll(code);
      await new Promise<void>(r => setTimeout(() => r(), 3000));
      throw no(410);
    });
    await pass(296000);
    expect(codes).toHaveLength(2);
    // (it once made a new one every three seconds from here on)
    await pass(600000);
    expect(codes).toHaveLength(4);
    yes = props('CodePage').code;
    await pass(8000);
    expect(finish).toHaveBeenCalledTimes(1);
  });

  test('the phone says yes: the TV goes on within a second', async () => {
    await show(page());
    await pass(10300);
    yes = 'C1';
    await pass(1000);
    expect(finish).toHaveBeenCalledTimes(1);
  });
});

describe('the Children mode page', () => {
  const screen = () => <ChildMode navigation={{goBack: () => {}} as never} route={{} as never} />;

  test('"Forgot it?": what is said comes with "You choose a new passcode next time.", though the socket hears first', async () => {
    mockApi.childMode = jest.fn(async () => ({on: true, maxAge: 7, passcodeSet: true}));
    const heard: ChildChange[] = [];
    const off = onChildModeChanged(c => heard.push(c));
    // (the server tells every device of the account, then answers; AppRoot follows the socket unless it is `own`)
    mockApi.childModeForgot = jest.fn(async () => {
      await Promise.resolve();
      if (!own.asking) heard.push({profileId: 'p1', kids: null});
      return {profile: {id: 'p1'}};
    });
    await show(screen());
    await act(async () => button('Leave Children mode').onPress());
    await act(async () => button('Forgot it?').onPress());
    await act(async () => void (await props('Ask').onGo('secret')));
    off();
    expect(heard).toEqual([{profileId: 'p1', kids: null, note: 'You choose a new passcode next time.'}]);
    expect(own.asking).toBe(false);
  });

  test('"Try again" stays there while it tries: without a button no key reaches the app', async () => {
    mockApi.childMode = jest.fn(async () => Promise.reject(no(502)));
    await show(screen());
    mockApi.childMode.mockImplementation(() => new Promise(() => {}));
    await act(async () => props('ErrorState').onAction());
    expect(tree.root.findAllByType('ErrorState' as never)).toHaveLength(1);
    expect(props('ErrorState').detail).toBe("Can't reach Aurora. Check your connection and try again.");
  });
});

test('asking the admin for a new password: the page waits through a restart of the server, and hears the yes', async () => {
  mockApi.resetOptions = jest.fn(async () => ({admin: true}));
  mockApi.resetRequest = jest.fn(async () => ({ticket: 'T'}));
  mockApi.resetStatus = jest.fn(async () => Promise.reject(no(502)));
  await show(<Reset admin="Elia" googleDevice={false} who={{profileId: 'p1', name: 'Dan'}} onSignedIn={() => {}} onExit={() => {}} />);
  await act(async () => line('Ask Elia').onPress());
  await pass(9000);
  expect(props('Tell')).toMatchObject({title: 'Elia has your message', wrong: '', waiting: "Can't reach Aurora. Check your connection and try again."});
  mockApi.resetStatus.mockImplementation(async () => ({status: 'approved', token: 't', name: 'Dan'}));
  await pass(4000);
  expect(props('Ask')).toMatchObject({title: 'Choose a new password', sub: 'For Dan'});
});

test('a picture that did not load is one picture: the next one of the same person is shown', async () => {
  setBaseUrl('http://here');
  const face = (v: number) => <Face name="Dan" uri={`/avatars/p1.jpg?v=${v}`} />;
  await show(face(1));
  await act(async () => props('Image').onError());
  expect(tree.root.findAllByType('Image' as never)).toHaveLength(0);
  await act(async () => tree.update(face(2)));
  expect(tree.root.findAllByType('Image' as never)).toHaveLength(1);
});

test('"Your face": a step of the remote shows the next one large, and draws nothing of the list again', async () => {
  await show(<YourFace navigation={{goBack: () => {}} as never} route={{} as never} />);
  const said = () => tree.root.findAll(n => (n.type as unknown) === 'Text').map(n => n.props.children);
  expect(said()).toContain('Panda');
  mockCells = 0;
  await act(async () => tree.root.findAllByType('Focusable' as never)[1].props.onFocusChange(true));
  expect(said()).toEqual(['Cat', 'Clay']);
  expect(mockCells).toBe(0);
});

test('"Your face", in children mode, of somebody whose face it does not offer: the remote has a face to start on', async () => {
  mockMe = {avatar: '🌿', kids: {maxAge: 7}};
  await show(<YourFace navigation={{goBack: () => {}} as never} route={{} as never} />);
  mockMe = {avatar: '🐼'};
  const faces = tree.root.findAllByType('Focusable' as never);
  expect(faces.some(f => /^Herb/.test(f.props.accessibilityLabel))).toBe(false);
  expect(faces.filter(f => f.props.hasTVPreferredFocus).map(f => f.props.accessibilityLabel)).toEqual(['Panda, Clay']);
});

test('the new password is the old one, typed twice out of sight: the page goes back to the first question for another', async () => {
  mockApi.me = jest.fn(async () => ({user: null, resetProfile: {id: 'p1', name: 'Dan'}}));
  mockApi.passwordOptions = jest.fn(async () => ({hasPassword: true, needsCurrent: false}));
  mockApi.changePassword = jest.fn(async (p: string) => (p === 'the old one' ? Promise.reject(no(400, {code: 'same', field: 'newPassword'})) : {ok: true, token: 't', session: 's'}));
  const done = jest.fn();
  await show(<NewPassword profileId="p1" current={null} onDone={done} onSignOut={() => {}} />);
  const answer = async (v: string) => {
    await act(async () => props('Ask').onChange(v));
    await act(async () => void (await props('Ask').onGo(v, false)));
  };
  await answer('the old one');
  expect(props('Ask').title).toBe('Once more, to be sure');
  await answer('the old one');
  expect(props('Ask')).toMatchObject({title: 'Choose a new password', value: '', wrong: "That's the old password. Choose a different one."});
  await answer('another');
  expect(props('Ask')).toMatchObject({title: 'Once more, to be sure', value: ''});
  await answer('another');
  expect(done).toHaveBeenCalledWith('t', 's');
});

test('a new password is due after a sign-in with Google: the old one, long forgotten, is not asked for', async () => {
  mockApi.me = jest.fn(async () => ({user: null, resetProfile: {id: 'p1', name: 'Dan'}}));
  mockApi.passwordOptions = jest.fn(async () => ({hasPassword: true, needsCurrent: false}));
  mockApi.changePassword = jest.fn(async () => Promise.reject(no(401, {code: 'current-needed'})));
  const done = jest.fn();
  await show(<NewPassword profileId="p1" current={null} onDone={done} onSignOut={() => {}} />);
  expect(props('Ask').title).toBe('Choose a new password');
  // (they took longer over it than the server's ten minutes: then it is)
  await act(async () => void (await props('Ask').onGo('fresh-one', true)));
  expect(props('Ask')).toMatchObject({title: 'Your password now', wrong: ''});
  await act(async () => tree.unmount());

  mockApi.changePassword.mockImplementation(async () => ({ok: true, token: 't', session: 's'}));
  await show(<NewPassword profileId="p1" current={null} onDone={done} onSignOut={() => {}} />);
  await act(async () => void (await props('Ask').onGo('fresh-one', true)));
  expect(done).toHaveBeenCalledWith('t', 's');
});

test('in with a new password from "Forgot it?": the TV remembers who watched, like after any other way in', async () => {
  mockApi.profiles = jest.fn(async () => [{id: 'p1', name: 'Dan', hasPassword: true}, {id: 'p2', name: 'Ann'}]);
  mockApi.resetOptions = jest.fn(async () => ({admin: true}));
  mockApi.resetWithCode = jest.fn(async () => ({token: 'T', name: 'Dan'}));
  mockApi.resetComplete = jest.fn(async () => ({profile: {id: 'p1'}, profileToken: 't', session: 's'}));
  const chosen = jest.fn();
  await show(<ProfileGate onChosen={chosen} />);
  await act(async () => tree.root.findAll(n => (n.type as unknown) === 'Focusable' && n.props.accessibilityLabel === 'Dan')[0].props.onPress());
  await act(async () => button('Forgot it?').onPress());
  await act(async () => line('I have a code from the admin').onPress());
  await act(async () => void (await props('Ask').onGo('K7M4-Q2PX')));
  await act(async () => void (await props('Ask').onGo('a new one', true)));
  expect(chosen).toHaveBeenCalledWith('p1', 't', 's', undefined);
  expect(await loadRecentProfiles()).toEqual(['p1']);
});

test('"Play on TV" from somebody who came to this home since the faces were read: the TV knows them', async () => {
  const house = [{id: 'p1', name: 'Dan'}];
  mockApi.profiles = jest.fn(async () => [...house]);
  await show(<ProfileGate onChosen={() => {}} />);
  house.push({id: 'p2', name: 'Ann', hasPassword: true} as never);
  let door = '';
  await act(async () => void (door = await mockPlayFrom('p2', {title: 'Arrival', who: "Ann's phone"})));
  expect(door).toBe('password');
  expect(props('Ask').sub).toBe("Ann, sent from Ann's phone");
  await act(async () => void (door = await mockPlayFrom('p3', {title: 'Arrival', who: 'somebody'})));
  expect(door).toBe('missing');
});

// What a page of the door asks once is asked again when nobody answered, and this TV's code is made once, not
// again for every little thing the page hears.
describe('on a bad line', () => {
  const labels = (type: string) => tree.root.findAll(n => (n.type as unknown) === type).map(n => n.props.label);
  const noLine = () => new ApiError(0, 'Cannot reach server');
  beforeEach(() => {
    let n = 0;
    mockApi.serverInfo = jest.fn(async () => ({adminName: 'Elia', googleDevice: true}));
    mockApi.deviceStart = jest.fn(async () => ({code: `C${++n}`, secret: 's', expiresIn: 300, linkPath: `/link?code=C${n}`}));
    mockApi.devicePoll = jest.fn(async () => ({pending: true}));
  });

  const code = () => tree.root.findByType('CodePage' as never).props.code;

  test('sign-in: the name of the admin comes in, and the code on the screen stays the one it is', async () => {
    let say = (_: object) => {};
    mockApi.serverInfo = jest.fn(() => new Promise(r => (say = r)));
    await show(<SignIn onSignedIn={() => {}} />);
    await pass(100);
    expect(code()).toBe('C1');
    await act(async () => say({adminName: 'Elia', googleDevice: true}));
    expect(labels('Btn')).toContain('Continue with Google');
    expect(code()).toBe('C1');
    // (the app around it is drawn anew: the same)
    await act(async () => tree.update(<SignIn onSignedIn={() => {}} />));
    expect(code()).toBe('C1');
    expect(mockApi.deviceStart).toHaveBeenCalledTimes(1);
  });

  test('sign-in: the one it was last drawn with is who hears of it', async () => {
    const before = jest.fn();
    const now = jest.fn();
    await show(<SignIn onSignedIn={before} />);
    await act(async () => tree.update(<SignIn onSignedIn={now} />));
    mockApi.devicePoll.mockImplementation(async () => ({profile: {id: 'p1'}, profileToken: 't', session: 's'}));
    await pass(4000);
    expect(before).not.toHaveBeenCalled();
    expect(now).toHaveBeenCalledTimes(1);
  });

  test('sign-in, opened while nobody answers: "Continue with Google" comes once there is a line', async () => {
    mockApi.serverInfo.mockRejectedValueOnce(noLine());
    await show(<SignIn onSignedIn={() => {}} />);
    expect(labels('Btn')).not.toContain('Continue with Google');
    await pass(2100);
    expect(labels('Btn')).toContain('Continue with Google');
  });

  test('a forgotten password, while nobody answers: the admin at once, the other ways when there is a line', async () => {
    mockApi.serverInfo.mockRejectedValueOnce(noLine());
    mockApi.resetOptions = jest.fn(async () => ({google: true, email: true, admin: true}));
    mockApi.resetOptions.mockRejectedValueOnce(noLine());
    await show(<ResetScreen who={{profileId: 'p1', name: 'Dana'}} onSignedIn={() => {}} onExit={() => {}} />);
    expect(labels('Line')).toEqual(['Ask the admin', 'I have a code from the admin', 'Back']);
    await pass(2100);
    expect(labels('Line')).toEqual(['Email me a link', 'Use Google', 'Ask Elia', 'I have a code from Elia', 'Back']);
    // (the focus stays where it is)
    expect(tree.root.findAll(n => (n.type as unknown) === 'Line' && n.props.focus).map(n => n.props.label)).toEqual(['Ask Elia']);
  });
});
