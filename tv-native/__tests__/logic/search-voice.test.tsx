// The microphone on Search (src/useSearchVoice.ts), with a recogniser that does as it is told.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

type Said = {type: string; session?: number; level?: number; text?: string; code?: number};
type Rig = {hear: (e: Said) => void; started: {lang: string; session: number}[]};
jest.mock('react-native', () => {
  const rig = {started: []} as unknown as Rig;
  const AuroraVoice = {
    availability: () => Promise.resolve({recognizer: true, intent: true, locale: 'en-US'}),
    start: (lang: string, session: number) => void rig.started.push({lang, session}),
    stop: () => {},
    cancel: () => {},
    startIntent: () => {},
  };
  return {
    ...jest.requireActual('./rn-stub.js'),
    rig,
    BackHandler: {addEventListener: () => ({remove: () => {}})},
    NativeModules: {AuroraVoice},
    NativeEventEmitter: class {
      addListener(_: string, fn: (e: Said) => void) {
        rig.hear = fn;
        return {remove: () => {}};
      }
    },
    PermissionsAndroid: {PERMISSIONS: {}, RESULTS: {GRANTED: 'granted'}, check: () => Promise.resolve(true)},
  };
});
jest.mock('../../src/personSync', () => ({personNow: () => null, setPersonPref: () => {}}));

import {useSearchVoice} from '../../src/useSearchVoice';

const {rig} = jest.requireMock('react-native') as {rig: Rig};
const nav = {setParams: jest.fn(), addListener: () => () => {}};
const heard = jest.fn();
let mic: ReturnType<typeof useSearchVoice>;
let drawn = 0;
const Page = ({opened}: {opened: boolean}) => {
  mic = useSearchVoice(nav as never, opened, heard);
  drawn++;
  return null;
};
const say = (e: Said) => act(async () => rig.hear({session: rig.started[rig.started.length - 1].session, ...e}));
const open = async (opened: boolean) => {
  let r: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<Page opened={opened} />);
  });
  return r!;
};

beforeEach(() => {
  rig.started = [];
  heard.mockReset();
});

test('opened by the remote’s key: it listens at once', async () => {
  const r = await open(true);
  expect(rig.started.map(s => s.lang)).toEqual(['en-US']);
  expect(nav.setParams).toHaveBeenCalledWith({voice: undefined});
  await act(async () => r.unmount());
});

test('the phone’s app speaks of the phone, not of a TV and its remote', async () => {
  const g = globalThis as {__AURORA_PHONE__?: boolean};
  g.__AURORA_PHONE__ = true;
  const r = await open(true);
  await say({type: 'error', code: 3}); // (another app holds the microphone)
  expect(mic.says).toBe('No microphone was found.');
  await act(async () => r.unmount());
  delete g.__AURORA_PHONE__;
});

test('how loud it is moves the dot, not the page', async () => {
  const r = await open(false);
  await act(async () => mic.press());
  await say({type: 'ready'});
  const before = drawn;
  for (const level of [0.2, 0.9, 0.4, 0.7]) await say({type: 'level', level});
  expect(drawn - before).toBeLessThan(2); // (it was once for each; React looks once at a state that is the same)
  expect((mic.level as unknown as {v: number}).v).toBe(0.7);
  await say({type: 'final', text: 'dune'});
  expect(heard).toHaveBeenCalledWith('dune');
  await act(async () => r.unmount());
});
