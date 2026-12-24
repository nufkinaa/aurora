// The TV's own update (src/update.ts, src/useUpdateOffer.ts) over a fake of the native half (UpdaterModule.kt).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockTv = {
  supported: true,
  mayInstall: true,
  status: 0,
  at: 0,
  published: '9.0.1',
  asked: [] as string[],
  done: (_: string) => {},
  fail: (_: Error) => {},
  quiet: [] as string[],
  onLeaving: [] as string[],
  steps: [] as string[],
  errors: [] as string[],
  app: new Set<(s: string) => void>(),
};
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  AppState: {
    currentState: 'active',
    addEventListener: (_: string, fn: (s: string) => void) => {
      mockTv.app.add(fn);
      return {remove: () => mockTv.app.delete(fn)};
    },
  },
  NativeModules: {
    AuroraUpdater: {
      download: (url: string) => {
        mockTv.asked.push(url);
        return new Promise<string>((done, fail) => Object.assign(mockTv, {done, fail}));
      },
      cancel: () => mockTv.fail(new Error('cancelled')),
      canInstall: async () => mockTv.mayInstall,
      install: async () => mockTv.steps.push('install'),
      armRelaunch: async () => mockTv.steps.push('armRelaunch'),
      quietStatus: async () => ({supported: mockTv.supported, status: mockTv.status, at: mockTv.at}),
      installQuietly: async (p: string) => {
        mockTv.quiet.push(p);
        return 'committed';
      },
      installOnLeaving: (p: string) => void mockTv.onLeaving.push(p),
    },
  },
}));
jest.mock('../../src/telemetry', () => ({cleanExit: () => {}, reportError: (_: string, w: string) => mockTv.errors.push(w), tmValue: () => {}, updateOffered: () => {}}));
jest.mock('../../src/api', () => ({getBaseUrl: () => 'http://tv.test', getSession: () => null}));
jest.mock('../../src/rootNav', () => ({currentRouteName: () => 'Home'}));
import type * as Update from '../../src/update';

const MIN = 60000;
const later = (ms = 0) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const build = {version: '9.0.1', url: 'http://tv.test/download'};
let u: typeof Update;
let overlay: typeof import('../../src/overlay');
let settle: typeof import('../../src/settle');
let Home: (p: {live: boolean}) => null;
let home: TestRenderer.ReactTestRenderer | null = null;
const show = (live: boolean) => act(() => (home ? home.update(<Home live={live} />) : void (home = TestRenderer.create(<Home live={live} />))));
// (the remote walks along the cards)
const walk = async (ms: number) => {
  for (let i = 0; i < ms; i += 400) {
    settle.noteMove();
    await later(400);
    expect(overlay.overlayOpen()).toBe(false);
  }
};
const leaveHome = () => {
  act(() => home?.unmount());
  home = null;
};
// (the sheet that is up, and closed with "Later")
const sheet = () => {
  const up = overlay.overlayOpen();
  act(() => overlay.closeOverlay());
  return up;
};
beforeEach(() => {
  jest.useFakeTimers({now: Date.UTC(2026, 11, 23)});
  Object.assign(mockTv, {supported: true, mayInstall: true, status: 0, at: 0, asked: [], quiet: [], onLeaving: [], steps: [], errors: []});
  mockTv.app.clear();
  (globalThis as {fetch: unknown}).fetch = async () => ({ok: true, json: async () => ({versionName: '9.0.1'})});
  jest.doMock('react', () => React); // (one React for the hook and the renderer)
  jest.isolateModules(() => {
    u = require('../../src/update');
    overlay = require('../../src/overlay');
    settle = require('../../src/settle');
    const {useUpdateOffer} = require('../../src/useUpdateOffer');
    Home = ({live}) => (useUpdateOffer(live), null);
  });
});
afterEach(() => {
  leaveHome();
  jest.useRealTimers();
});

describe('a TV that updates itself', () => {
  const comes = async () => {
    expect(await u.holdPromptFor(build)).toBe(true);
    mockTv.done('/a.apk');
    await later();
  };

  test('a question of Android over Aurora (the microphone, the assistant) is not leaving Aurora', async () => {
    await comes();
    mockTv.app.forEach(fn => fn('background')); // (React Native's word for a pause as well)
    await later();
    expect(mockTv.quiet).toEqual([]);
    expect(mockTv.onLeaving).toEqual(['/a.apk']); // (UpdaterModule.kt knows when nothing of Aurora is to be seen)
  });

  test('"Restart now" that Android refuses a moment later says so', async () => {
    await comes();
    let said = '';
    u.restartIntoUpdate().catch(e => (said = e.message));
    await later(3000);
    expect(mockTv.quiet).toEqual(['/a.apk']);
    expect(said).toBe('');
    Object.assign(mockTv, {status: -1, at: Date.now()});
    await later(1500);
    expect(said).toBe('This TV cannot install it by itself');
  });

  test('…and one that is never answered does not wait for good', async () => {
    await comes();
    let said = '';
    u.restartIntoUpdate().catch(e => (said = e.message));
    await later(10 * MIN);
    expect(said).toBe('This TV cannot install it by itself');
  });

  test('refused as they left: it is not said to be ready again, the ordinary question comes', async () => {
    await comes();
    expect(u.updateReady()).toEqual(build);
    await later(MIN);
    Object.assign(mockTv, {status: 4, at: Date.now()});
    expect(await u.holdPromptFor(build)).toBe(false);
    expect(u.updateReady()).toBeNull();
  });

  test('never under a hand that is moving: its OK, meant for a card, would be "Restart now"', async () => {
    show(true);
    await walk(5000);
    mockTv.done('/a.apk');
    await walk(40000);
    await later(20000);
    expect(overlay.overlayOpen()).toBe(true);
  });

  test('"Later" is an answer: the restart is asked for once, not after every movie', async () => {
    show(true);
    await later(7000);
    mockTv.done('/a.apk');
    await later(3000);
    expect(sheet()).toBe(true);
    for (let i = 0; i < 3; i++) {
      show(false);
      await later(5 * MIN);
      show(true);
      await later(MIN);
      expect(sheet()).toBe(false);
    }
  });
});

describe('a TV that has to be asked', () => {
  beforeEach(() => void (mockTv.supported = false));

  test('never under a hand that is moving: its OK would be "Update now"', async () => {
    show(true);
    await walk(10000);
    await later(2500);
    expect(overlay.overlayOpen()).toBe(true);
  });

  test('the build comes while the question is read', async () => {
    show(true);
    await later(7000);
    expect(overlay.overlayOpen()).toBe(true);
    expect(mockTv.asked).toEqual([build.url]);
  });

  test('…once: a question that comes back after "Later" does not read 50 MB again; one that broke off is begun again', async () => {
    const ask = async () => {
      show(true);
      await later(7000);
      expect(sheet()).toBe(true);
      show(false);
    };
    await ask();
    mockTv.fail(new Error('timeout'));
    await later(11 * MIN);
    await ask();
    expect(mockTv.asked).toHaveLength(2);
    mockTv.done('/a.apk');
    await later(11 * MIN);
    await ask();
    expect(mockTv.asked).toHaveLength(2);
  });

  test('…not when Android does not let Aurora install yet: nothing is fetched for nothing', async () => {
    mockTv.mayInstall = false;
    show(true);
    await later(7000);
    expect(overlay.overlayOpen()).toBe(true);
    expect(mockTv.asked).toEqual([]);
  });

  test('"Later" holds its ten minutes when somebody else sits down', async () => {
    show(true);
    await later(7000);
    expect(sheet()).toBe(true);
    leaveHome(); // (who is watching?)
    show(true);
    await later(7000);
    expect(sheet()).toBe(false);
    await later(7000);
    leaveHome();
    await later(10 * MIN);
    show(true);
    await later(7000);
    expect(sheet()).toBe(true);
  });

  test('it opens again as the new version: asked for before Android takes over', async () => {
    await u.installUpdate('/a.apk');
    expect(mockTv.steps).toEqual(['armRelaunch', 'install']);
  });
});

test('Cancel is no fault of the update: only one that breaks off is reported', async () => {
  const one = u.downloadUpdate(build.url, () => {}).catch(e => e.message);
  u.cancelDownload();
  expect(await one).toBe('cancelled');
  expect(mockTv.errors).toEqual([]);
  const two = u.downloadUpdate(build.url, () => {}).catch(e => e.message);
  mockTv.fail(new Error('timeout'));
  expect(await two).toBe('timeout');
  expect(mockTv.errors).toEqual(['the update did not download']);
});
