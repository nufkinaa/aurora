// More than two copies of a film on the phone: the one a person chooses is the one that plays, from the
// list, from the page's own button, at once and after the server has answered (src/phone/title/Versions.tsx).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => ({...jest.requireActual('./rn-stub.js'), FlatList: () => null}));
jest.mock('../../src/phone/ui/Tap', () => ({__esModule: true, default: (p: object) => jest.requireActual('react').createElement('Tap', p)}));
jest.mock('../../src/phone/ui/Btn', () => ({__esModule: true, default: (p: object) => jest.requireActual('react').createElement('Tap', p), IconBtn: () => null}));
jest.mock('../../src/phone/ui/Icon', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/phone/ui/Bone', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/phone/ui/Words', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/phone/ui/Sheet', () => ({
  __esModule: true,
  default: ({children, footer}: Record<string, never>) => jest.requireActual('react').createElement('Sheet', null, children, footer),
  useCloseSheet: () => (then?: () => void) => {
    jest.requireActual('../../src/overlay').closeOverlay();
    then?.();
  },
}));
jest.mock('../../src/phone/theme', () => ({colors: {}, size: {}, type: {}}));
jest.mock('../../src/phone/native', () => ({phoneNative: {haptic: () => {}}}));
jest.mock('../../src/navigation', () => ({}));
jest.mock('../../src/rootNav', () => ({rootNav: () => ({})}));
jest.mock('../../src/navLock', () => ({canNavigate: () => true, navWait: () => 0}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/telemetry', () => ({titleShown: () => {}, uiHit: () => {}}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/usage', () => ({track: () => {}, trackError: () => {}}));
jest.mock('../../src/myList', () => ({onMyList: async () => false, setMyList: async () => {}, onListChanged: () => () => {}, listable: () => true, sameTitle: () => false}));
jest.mock('../../src/navSection', () => ({useMe: () => ({id: 'p1', follows: []}), patchMe: () => {}}));
jest.mock('../../src/realtime', () => ({isOpen: () => true, onMessage: () => () => {}}));
jest.mock('../../src/toast', () => ({showToast: () => {}}));

import {api} from '../../src/api';
import {closeOverlay, useOverlay} from '../../src/overlay';
import {openVersions} from '../../src/phone/title/Versions';
import {usePage} from '../../src/title/usePage';

const file = (id: string, height: number) => ({id, height, width: Math.round(height * 1.78), sizeBytes: height * 1e6, fileName: `${id}.mkv`});
const files = [file('best', 2160), file('mid', 1080), file('small', 720), file('smaller', 480)];
let chosen: string;
let answers: (() => void)[]; // the server's, held back until they are let go
let slow: boolean;
const chose: string[] = [];
const nav = {push: jest.fn(), goBack: jest.fn(), canGoBack: () => true, isFocused: () => true, addListener: () => () => {}};
const held = () => (slow ? new Promise<void>(ok => answers.push(ok)) : Promise.resolve());

beforeEach(() => {
  chosen = 'best';
  answers = [];
  slow = false;
  chose.length = 0;
  nav.push.mockClear();
  Object.assign(api, {
    torrentsOff: async () => false,
    // whichever of them is asked for, the chosen one is the answer
    item: async () => (await held(), {...files.find(f => f.id === chosen), type: 'movie', title: 'The Film', imdbId: 'tt1', duration: 6000, versions: files}),
    shelf: async () => [],
    state: async () => ({progress: {}}),
    discoverMeta: async () => ({type: 'movie', title: 'The Film', seasons: []}),
    myDownloads: async () => [],
    serverInfo: async () => ({}),
    torrentSources: async () => ({streams: [], release: null}),
    householdFor: async () => ({from: []}),
    chooseVersion: async (_p: string, id: string) => {
      chose.push(id);
      chosen = id;
      await held();
    },
  });
});

let page: ReturnType<typeof usePage>;
const Page = () => {
  page = usePage({item: {id: 'best', type: 'movie', title: 'The Film'}} as never, nav as never, true, {versions: openVersions, brief: true});
  return null;
};
const Panel = () => {
  const o = useOverlay();
  return o?.kind === 'panel' ? o.panel : null;
};
let tree: TestRenderer.ReactTestRenderer;
const flush = () =>
  act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
const line = (what: string) => tree.root.findAll(n => (n.type as unknown) === 'Tap' && String(n.props.accessibilityLabel || n.props.label || '').startsWith(what))[0];
const press = async (what: string) => {
  const at = line(what);
  if (!at) throw new Error(`nothing called ${what}`);
  await act(async () => at.props.onPress());
  await flush();
};
beforeEach(async () => {
  await act(async () => {
    tree = TestRenderer.create(
      <>
        <Page />
        <Panel />
      </>,
    );
  });
  await flush();
  await act(async () => openVersions(page.page, null));
  await flush();
});
afterEach(() =>
  act(async () => {
    closeOverlay();
    tree.unmount();
  }),
);
const played = () => nav.push.mock.calls.map(c => [c[0], c[1].id]);

test('every copy is listed, and the tick is where Play goes', async () => {
  expect(['4K', '1080p', '720p'].map(w => line(w).props.accessibilityState.checked)).toEqual([true, false, false]);
  await press('720p');
  expect(['4K', '1080p', '720p'].map(w => line(w).props.accessibilityState.checked)).toEqual([false, false, true]);
  expect(chose).toEqual(['small']);
});

test('Play in the list plays the one that was pressed, and the page means it from then on', async () => {
  await press('1080p');
  await press('Play');
  expect(played()).toEqual([['Player', 'mid']]);
  await act(async () => page.act.press());
  await flush();
  expect(played()).toEqual([['Player', 'mid'], ['Player', 'mid']]);
});

test('it is not the best one that plays while the server is still being told', async () => {
  slow = true;
  await press('720p');
  await act(async () => closeOverlay());
  await act(async () => page.act.press());
  expect(played()).toEqual([['Player', 'small']]);
  slow = false;
  answers.splice(0).forEach(go => go());
  await flush();
  await act(async () => page.act.press());
  expect(played().pop()).toEqual(['Player', 'small']);
});

test('a second change of mind counts', async () => {
  await press('720p');
  await press('1080p');
  await press('Play');
  expect(chose).toEqual(['small', 'mid']);
  expect(played()).toEqual([['Player', 'mid']]);
});
