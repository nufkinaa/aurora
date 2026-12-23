// A newer app on the TV (src/components/UpdateSheet.tsx, src/update.ts), with a fake of the native half
// (UpdaterModule.kt: one download at a time, into one file; "cancelled" is noticed at the next bytes).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

type Native = {url: string; done: (path: string) => void; fail: (e: Error) => void};
const mockTv = {
  running: null as Native | null,
  fetched: 0,
  cancelled: 0,
  installed: [] as string[],
  quiet: [] as string[],
  quietFails: '',
  mayInstall: true,
  app: new Set<(s: string) => void>(),
  bytes: new Set<(p: object) => void>(),
};
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  ScrollView: 'ScrollView',
  BackHandler: {addEventListener: () => ({remove: () => {}})},
  AppState: {
    currentState: 'active',
    addEventListener: (_: string, fn: (s: string) => void) => {
      mockTv.app.add(fn);
      return {remove: () => mockTv.app.delete(fn)};
    },
  },
  NativeEventEmitter: class {
    addListener(_: string, fn: (p: object) => void) {
      mockTv.bytes.add(fn);
      return {remove: () => mockTv.bytes.delete(fn)};
    }
  },
  NativeModules: {
    AuroraUpdater: {
      download: (url: string) =>
        new Promise<string>((done, fail) => {
          if (mockTv.running) return fail(new Error('a download is already running'));
          mockTv.fetched++;
          mockTv.running = {url, done: p => ((mockTv.running = null), done(p)), fail: e => ((mockTv.running = null), fail(e))};
        }),
      cancel: () => void mockTv.cancelled++,
      canInstall: async () => mockTv.mayInstall,
      openInstallSettings: async () => true,
      install: async (p: string) => mockTv.installed.push(p),
      quietStatus: async () => ({supported: true, status: 0, at: 0}),
      installQuietly: async (p: string) => {
        if (mockTv.quietFails) throw new Error(mockTv.quietFails);
        mockTv.quiet.push(p);
        return 'committed';
      },
      canRelaunch: async () => true,
      armRelaunch: async () => true,
    },
  },
}));
jest.mock('../../src/components/Focusable', () => ({__esModule: true, default: 'Focusable'}));
jest.mock('../../src/components/Icon', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/focus', () => ({useKeyTrap: () => {}, useFocusFallback: () => {}}));
jest.mock('../../src/usage', () => ({track: () => {}, trackError: () => {}}));
jest.mock('../../src/telemetry', () => ({cleanExit: () => {}, reportError: () => {}, tmValue: () => {}, updateOffered: () => {}}));
jest.mock('../../src/api', () => ({getBaseUrl: () => 'http://tv.test', getSession: () => null}));
jest.mock('@react-native-async-storage/async-storage', () => ({__esModule: true, default: {getItem: async () => null, setItem: async () => {}}}));
import {UpdateReadySheet, UpdateSheet} from '../../src/components/UpdateSheet';
import {closeOverlay, openActions, openUpdate, openUpdateReady, overlayOpen, useOverlay} from '../../src/overlay';
import {holdPromptFor, updateReady} from '../../src/update';

const App = () => {
  const o = useOverlay();
  return o?.kind === 'update' ? <UpdateSheet info={o.info} /> : o?.kind === 'updateReady' ? <UpdateReadySheet info={o.info} /> : null;
};
let tree: TestRenderer.ReactTestRenderer;
let n = 0;
let info: {version: string; url: string};
const hosts = (type: string) => tree.root.findAll(x => (x.type as unknown) === type);
const words = () => hosts('Text').map(x => x.children.join(''));
const buttons = () => hosts('Focusable').map(x => x.props.accessibilityLabel);
const press = (label: string) => act(async () => void hosts('Focusable').find(x => x.props.accessibilityLabel === label)!.props.onPress());
const later = (fn: () => void) => act(async () => fn());
const app = (s: string) => later(() => [...mockTv.app].forEach(fn => fn(s)));
beforeEach(() => {
  Object.assign(mockTv, {running: null, fetched: 0, cancelled: 0, installed: [], quiet: [], quietFails: '', mayInstall: true});
  info = {version: `9.0.${++n}`, url: 'http://tv.test/download'};
  act(() => void (tree = TestRenderer.create(<App />)));
});
afterEach(() =>
  act(async () => {
    closeOverlay();
    tree.unmount();
    mockTv.running?.fail(new Error('cancelled'));
  }),
);

test('fetched, then handed to Android', async () => {
  act(() => openUpdate(info));
  await press('Update now');
  await later(() => mockTv.running!.done('/a.apk'));
  expect(mockTv.installed).toEqual(['/a.apk']);
  expect(words()).toContain('Android asks you to confirm. Aurora opens again as the new version.');
});

test('a film sent from the phone while it is fetched: the fetching ends, and no installer comes over the film', async () => {
  act(() => openUpdate(info));
  await press('Update now');
  act(() => closeOverlay()); // (remote/open.ts)
  expect(mockTv.cancelled).toBe(1);
  await later(() => mockTv.running!.done('/a.apk'));
  expect(mockTv.installed).toEqual([]);
});

test('Cancel on a line that stands still: what is open by the time it is noticed stays open', async () => {
  act(() => openUpdate(info));
  await press('Update now');
  await press('Cancel');
  expect(overlayOpen()).toBe(false);
  expect(mockTv.cancelled).toBe(1);
  act(() => openActions({title: 'Another question', items: []}));
  await later(() => mockTv.running!.fail(new Error('cancelled')));
  expect(overlayOpen()).toBe(true);
});

describe('the same build came by itself (useUpdateOffer.ts)', () => {
  const comes = async () => {
    await act(async () => void (await holdPromptFor(info)));
    expect(mockTv.fetched).toBe(1);
  };
  test('it is here: Settings, Update offers the restart, and fetches nothing again', async () => {
    await comes();
    await later(() => mockTv.running!.done('/a.apk'));
    act(() => openUpdate(info));
    expect(words()).toContain('An update is ready');
    await press('Restart now');
    expect(mockTv.quiet).toEqual(['/a.apk']);
    expect(mockTv.fetched).toBe(1);
  });
  test('it is on its way: Update now waits for that one', async () => {
    await comes();
    act(() => openUpdate(info));
    await press('Update now');
    await later(() => mockTv.bytes.forEach(fn => fn({received: 10 * 1048576, total: 40 * 1048576})));
    expect(words()).toContain('10 MB of 40 MB');
    await later(() => mockTv.running!.done('/a.apk'));
    expect(words()).toContain('An update is ready');
    expect(mockTv.installed).toEqual([]);
  });
  test('…and is lost: Try again fetches it', async () => {
    await comes();
    act(() => openUpdate(info));
    await press('Update now');
    await later(() => mockTv.running!.fail(new Error('timeout')));
    await press('Try again');
    expect(mockTv.fetched).toBe(2);
  });
  test('it does not go in by itself: said, and the ordinary way is there', async () => {
    await comes();
    await later(() => mockTv.running!.done('/a.apk'));
    act(() => openUpdateReady(info));
    mockTv.quietFails = 'not allowed to install apps yet';
    await press('Restart now');
    expect(words()).toContain('not allowed to install apps yet');
    expect(updateReady()).toBeNull();
    mockTv.mayInstall = false;
    await press('Update now');
    expect(buttons()).toEqual(['Open that screen', 'Later']);
  });
});

describe('OK twice, on a TV too busy to change the button in between', () => {
  const twice = (label: string) =>
    act(async () => {
      const b = hosts('Focusable').find(x => x.props.accessibilityLabel === label)!;
      b.props.onPress();
      b.props.onPress();
    });
  test('Update now: fetched once, and Android asks once', async () => {
    act(() => openUpdate(info));
    await twice('Update now');
    expect(words()).toContain('Fetching it');
    await later(() => mockTv.running!.done('/a.apk'));
    expect(mockTv.installed).toEqual(['/a.apk']);
    expect(mockTv.fetched).toBe(1);
  });
  test('Restart now: it is installed, and nothing says that it is not there', async () => {
    await act(async () => void (await holdPromptFor(info)));
    await later(() => mockTv.running!.done('/a.apk'));
    act(() => openUpdateReady(info));
    await twice('Restart now');
    expect(mockTv.quiet).toEqual(['/a.apk']);
    expect(buttons()).toEqual(['Installing']);
  });
});

test('no to Android: Aurora asks again, and has not to fetch it again', async () => {
  act(() => openUpdate(info));
  await press('Update now');
  await later(() => mockTv.running!.done('/a.apk'));
  expect(buttons()).toEqual(['Close']);
  await app('background');
  await app('active');
  expect(buttons()).toEqual(['Update now', 'Later']);
  await press('Update now');
  expect(mockTv.installed).toEqual(['/a.apk', '/a.apk']);
  expect(mockTv.fetched).toBe(1);
});
