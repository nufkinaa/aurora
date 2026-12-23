// The TV's Search page (src/screens/Search.tsx): where the focus goes, and what stands on it.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockFocus = jest.fn(); // who was given the focus
function mockHost(name: string, handle?: (p: Record<string, unknown>) => object) {
  const R = jest.requireActual('react');
  return {
    __esModule: true,
    default: (p: Record<string, unknown>) => {
      R.useImperativeHandle(p.ref, () => (handle ? handle(p) : {}), []);
      return R.createElement(name, p, p.head as never, p.empty as never, p.foot as never, p.children as never);
    },
  };
}
const mockDismiss = jest.fn();
jest.mock('react-native', () => ({...jest.requireActual('./rn-stub.js'), Keyboard: {dismiss: () => mockDismiss()}}));
jest.mock('../../src/components/Btn', () => mockHost('Btn', p => ({requestTVFocus: () => mockFocus(p.uiId)})));
jest.mock('../../src/components/Field', () => mockHost('Field'));
jest.mock('../../src/components/Grid', () => ({...mockHost('Grid', () => ({top: () => mockFocus('first card')})), GridWaiting: () => null}));
jest.mock('../../src/components/Lead', () => {
  const R = jest.requireActual('react');
  return {
    LEAD_H: 222,
    __esModule: true,
    default: (p: {playRef: object; item: object}) => {
      R.useImperativeHandle(p.playRef, () => ({requestTVFocus: () => mockFocus('play')}), []);
      return R.createElement('Lead', p);
    },
  };
});
jest.mock('../../src/components/Line', () => mockHost('Line'));
jest.mock('../../src/components/NavRail', () => mockHost('NavRail'));
jest.mock('../../src/components/Face', () => mockHost('Face'));
jest.mock('../../src/components/Focusable', () => mockHost('Focusable'));
jest.mock('../../src/components/Skeleton', () => mockHost('Skeleton'));
jest.mock('../../src/components/People', () => ({PersonSheet: mockHost('PersonSheet').default}));
jest.mock('../../src/components/States', () => ({Empty: mockHost('Empty').default, ErrorState: mockHost('ErrorState').default}));
const mockAsk = jest.fn();
const mockThink = jest.fn();
jest.mock('../../src/api', () => ({
  api: {
    searchAll: (...a: unknown[]) => mockAsk(...a),
    aiStatus: () => Promise.resolve({enabled: true}),
    aiRecommend: (...a: unknown[]) => mockThink(...a),
    popular: () => Promise.resolve({items: []}),
    recentSearches: () => Promise.resolve({items: []}),
    addRecentSearch: () => Promise.resolve({items: []}),
  },
}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/focus', () => ({noteOwnFocusMove: () => {}, useFocusFallback: () => {}}));
jest.mock('../../src/navLock', () => ({canNavigate: () => true}));
jest.mock('../../src/navSection', () => ({goSection: jest.fn(), useMe: () => ({})}));
jest.mock('../../src/pageAhead', () => ({titleParams: (item: object) => ({item})}));
jest.mock('../../src/playFrom', () => ({playFrom: jest.fn()}));
jest.mock('../../src/telemetry', () => ({tmLap: () => {}, tmStart: () => {}}));
jest.mock('../../src/usage', () => ({track: () => {}}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
const mockMic = {on: false, failed: false, heard: (_: string) => {}};
const mockStop = jest.fn();
jest.mock('../../src/useSearchVoice', () => {
  const R = jest.requireActual('react');
  return {
    useSearchVoice: (_nav: object, _opened: boolean, heard: (text: string) => void) => {
      mockMic.heard = heard;
      const [, draw] = R.useState(0);
      const stop = R.useCallback(() => {
        mockStop();
        mockMic.on = mockMic.failed = false;
        draw((n: number) => n + 1);
      }, []);
      return {...mockMic, level: {interpolate: () => 1}, words: '', says: "Didn't hear anything", other: null, press: () => {}, stop, switchLang: () => {}};
    },
  };
});

import {clearProfileCaches} from '../../src/profileScope';
import SearchScreen from '../../src/screens/Search';

const nav = {push: jest.fn(), setParams: jest.fn()};
let r: TestRenderer.ReactTestRenderer;
const page = (params?: object) => React.createElement(SearchScreen as React.ComponentType<object>, {navigation: nav, route: {params}} as object);
const all = (name: string) => r.root.findAll(n => (n.type as unknown) === name).map(n => n.props);
const mic = () => all('Btn').find(p => p.uiId === 'search.voice')!;
const pass = (t: number) => act(async () => void (await jest.advanceTimersByTimeAsync(t)));
const typed = (q: string) => act(async () => all('Field')[0].onChangeText(q));
const ok = (text = all('Field')[0].value) => act(async () => all('Field')[0].onSubmitEditing({nativeEvent: {text}}));
const dune = {q: 'dune', results: [{key: 'dune', id: 'dune', title: 'Dune', type: 'movie', year: 2021, match: {tier: 1000, kind: 'title'}}], related: []};
const nothing = {q: '', results: [], related: []};

beforeEach(async () => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  clearProfileCaches();
  mockMic.on = mockMic.failed = false;
  mockAsk.mockResolvedValue(dune);
  await act(async () => {
    r = TestRenderer.create(page());
  });
});
afterEach(async () => {
  await act(async () => r.unmount());
  jest.useRealTimers();
});

describe('a sentence that was sent off, its films seconds away', () => {
  const send = async () => {
    mockAsk.mockResolvedValue(nothing);
    mockThink.mockImplementation(() => new Promise(done => setTimeout(() => done({items: [{id: 'paddington', title: 'Paddington', type: 'movie'}]}), 4000)));
    await typed('something funny for the family');
    await ok();
    await act(async () => mic().onFocusChange?.(true));
    await pass(1000);
    expect(mockFocus.mock.calls).toEqual([['search.voice']]);
  };
  test('who waits lands on the first of them', async () => {
    await send();
    await pass(4000);
    expect(mockFocus.mock.calls).toEqual([['search.voice'], ['first card']]);
  });
  test('who has gone elsewhere meanwhile is left there', async () => {
    await send();
    await act(async () => mic().onFocusChange?.(false)); // (LEFT, to the field: the keyboard is open)
    await pass(4000);
    expect(mockFocus.mock.calls).toEqual([['search.voice']]);
  });
});

describe('nothing found', () => {
  const none = async (away: boolean) => {
    mockAsk.mockImplementation(() => new Promise(done => setTimeout(() => done(nothing), 2000)));
    mockThink.mockResolvedValue({items: []});
    await typed('qwerty');
    await ok();
    await act(async () => mic().onFocusChange?.(true));
    if (away) await act(async () => mic().onFocusChange?.(false)); // (LEFT, to the field: the keyboard is open)
    await pass(2100);
    return all('Empty')[0].claimFocus;
  };
  test('takes who waited for it to its button', async () => expect(await none(false)).toBe(true));
  test('leaves who types again in the field', async () => expect(await none(true)).toBe(false));
});

describe('the microphone heard nothing, and its words stand where the answer goes', () => {
  const answerShown = () => [all('Lead').length, all('Grid')[0].groups.length > 0, mockFocus.mock.calls.pop()];
  beforeEach(async () => {
    mockMic.failed = true;
    await act(async () => r.update(page()));
  });
  test('words from the TV’s own search are answered', async () => {
    await act(async () => r.update(page({q: 'dune'})));
    await pass(50);
    expect(answerShown()).toEqual([1, true, ['play']]);
  });
  test('and so are the ones in the field, sent off again', async () => {
    await act(async () => r.unmount());
    mockMic.failed = false;
    await act(async () => {
      r = TestRenderer.create(page());
    });
    await typed('dune');
    await pass(300);
    mockMic.failed = true;
    await act(async () => r.update(page()));
    await ok();
    await pass(50);
    expect(answerShown()).toEqual([1, true, ['play']]);
  });
});

test('words that come together with their OK (the keyboard’s own microphone, a phone as the remote) are sent off', async () => {
  const {onChangeText, onSubmitEditing} = all('Field')[0];
  await act(async () => {
    onChangeText('dune');
    onSubmitEditing({nativeEvent: {text: 'dune'}});
  });
  await act(async () => mic().onFocusChange?.(true));
  await pass(50);
  expect(mockAsk.mock.calls.pop()).toEqual(['dune', expect.objectContaining({commit: true})]);
  expect(mockFocus.mock.calls).toEqual([['search.voice'], ['play']]);
});

test('Try again asks for what was said as what was said', async () => {
  const said = 'search for the movie dune';
  mockAsk.mockRejectedValueOnce(new Error('down'));
  await act(async () => mockMic.heard(said));
  await pass(50);
  await act(async () => all('ErrorState')[0].onAction());
  await pass(50);
  expect(mockAsk.mock.calls.map(([q, o]) => [q, o.voice])).toEqual([[said, true], [said, true]]);
});

test('the remote’s microphone key while the keyboard is open: the keyboard goes', async () => {
  const listen = async () => {
    mockMic.on = true;
    await act(async () => r.update(page()));
    return [mockDismiss.mock.calls.length, mockFocus.mock.calls.length];
  };
  expect(await listen()).toEqual([0, 0]); // (from the button beside the field there is none)
  mockMic.on = false;
  await act(async () => r.update(page()));
  await act(async () => all('Field')[0].onFocus());
  expect(await listen()).toEqual([1, 1]);
  expect(mockFocus).toHaveBeenCalledWith('search.voice');
});

test('a person’s sheet does not lie over the next question', async () => {
  mockAsk.mockResolvedValue({q: 'tom hanks', results: [{key: 'big', id: 'big', title: 'Big', type: 'movie'}], related: [], person: {id: 31, name: 'Tom Hanks', dept: 'Acting', first: true, count: 1}});
  await typed('tom hanks');
  await pass(300);
  const open = async () => {
    await act(async () => all('Focusable').find(p => p.uiId === 'search.person.open')!.onPress());
    expect(all('PersonSheet')).toHaveLength(1);
  };
  await open();
  await act(async () => r.update(page({q: 'tom hanks'}))); // (the TV's own search)
  expect(all('PersonSheet')).toHaveLength(0);
  await act(async () => r.update(page()));
  await pass(50);
  await open();
  mockMic.on = true; // (the remote's key)
  await act(async () => r.update(page()));
  expect(all('PersonSheet')).toHaveLength(0);
});
