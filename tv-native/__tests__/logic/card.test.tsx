// A card (src/components/Card.tsx): what it asks for, what it says, and what it does when the picture fails.
import React from 'react';
import TestRenderer, {act, ReactTestInstance} from 'react-test-renderer';
import {HeroItem, setBaseUrl, setSession} from '../../src/api';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock('@react-navigation/native', () => ({NavigationContext: require('react').createContext(undefined)}));
const mockHeard = new Map<string, () => void>();
jest.mock('../../src/realtime', () => ({
  onMessage: (type: string, f: () => void) => {
    mockHeard.set(type, f);
    return () => mockHeard.delete(type);
  },
}));
const mockAgain = jest.fn();
jest.mock('../../src/specs/AuroraCardNativeComponent', () => ({__esModule: true, default: 'Face', Commands: {again: (n: unknown) => mockAgain(n)}}));
import Card from '../../src/components/Card';
import {goingWords} from '../../src/leadWords';
import * as usage from '../../src/usage';
import Focusable from '../../src/components/Focusable';

const BASE = 'http://192.168.1.10:4000';
beforeAll(() => {
  setBaseUrl(BASE);
  setSession('s1');
});
let r: TestRenderer.ReactTestRenderer;
const show = (item: Partial<HeroItem>, props: {wide?: boolean; frame?: boolean; caption?: boolean} = {}) => {
  act(() => {
    r = TestRenderer.create(<Card item={{id: 'a', title: 'Silo', ...item} as HeroItem} onPress={() => {}} {...props} />, {createNodeMock: () => ({})});
  });
};
// (every native component is the same stub here; the card's is the one with a picture)
const face = () => r.root.find(n => (n.type as unknown) === 'Face' && 'sized' in n.props) as ReactTestInstance;
const plain = (s?: string) => s && s.replace(/\u200e/g, '');
afterEach(() => act(() => r.unmount()));

describe('the picture', () => {
  const FOUND = '/img/poster/tt1234567?type=movie&t=Silo&y=2024';
  test('a title without a poster of its own shows the one the server finds by its number', () => {
    show({imdbId: 'tt1234567', type: 'movie', year: 2024, cover: null, source: 'stream'});
    expect(face().props.uri).toBe(`${BASE}${FOUND}&w=256`);
    expect(JSON.parse(face().props.headersJson)).toEqual({'X-Session': 's1'});
  });
  test('its name stands there while the server looks for one, and when there is none', () => {
    const name = () => [face().props.guess, plain(face().props.tileTitle)];
    const it = {imdbId: 'tt1234567', type: 'movie' as const, year: 2024, cover: null, source: 'stream' as const};
    show(it);
    expect(name()).toEqual([true, 'Silo']);
    act(() => face().props.onImageLoaded({nativeEvent: {uri: face().props.uri, shown: face().props.uri}}));
    act(() => r.unmount());
    show(it); // (this run has drawn it: it is there within a frame)
    expect(name()).toEqual([false, undefined]);
    act(() => r.unmount());
    show({...it, cover: '/img/abc'});
    expect(name()).toEqual([false, undefined]);
  });
  test('one that has a poster keeps the other in reserve', () => {
    show({imdbId: 'tt1234567', type: 'movie', year: 2024, cover: '/img/abc'});
    expect(face().props.uri).toBe(`${BASE}/img/abc?w=256`);
    expect(face().props.backupUri).toBe(`${BASE}${FOUND}&w=256`);
  });
  test('one in reserve that the server cannot make small is made small on the TV', () => {
    const reserve = () => [face().props.backupUri, face().props.backupSized];
    show({id: 'f1', imdbId: 'tt1234567', type: 'movie', cover: '/img/abc', backdrop: '/img/still/f1'}, {wide: true, frame: true});
    expect(reserve()).toEqual([`${BASE}/img/still/f1`, false]);
    act(() => r.unmount());
    show({id: 'f1', imdbId: 'tt1234567', type: 'movie', cover: '/img/abc'}, {wide: true, frame: true});
    expect(reserve()).toEqual([`${BASE}/img/abc?w=480`, true]);
  });
  test('no picture and no number: its name', () => {
    show({cover: null});
    expect(face().props.uri).toBeUndefined();
    expect(plain(face().props.tileTitle)).toBe('Silo');
  });
});

describe('the words', () => {
  const says = () => [plain(face().props.title), face().props.sub];
  const row = {wide: true, frame: true}; // (Continue Watching)
  test('an episode: its show, its place and its name (in Continue Watching how much is left: the name stands beside the heading)', () => {
    const ep = {id: 'e4', showId: 'sh', showTitle: 'Silo', title: 'Truth', season: 2, episode: 4, progress: {position: 600, duration: 3000}} as Partial<HeroItem>;
    show(ep, {wide: true});
    expect(says()).toEqual(['Silo', 'S2 E4 · Truth']);
    act(() => r.unmount());
    show(ep, row);
    expect(says()).toEqual(['Silo', 'S2 E4 · 40 min left']);
    expect(goingWords(ep as HeroItem).called).toBe('Truth');
  });
  test('the next episode, when it is not here yet, says which one it is', () => {
    const next = {id: 'stream|tt1|2|5', source: 'stream', type: 'show', showId: 'sh', showTitle: 'Silo', title: 'Silo', season: 2, episode: 5, episodeTitle: 'The Way Out', upNext: true, away: true} as Partial<HeroItem>;
    show(next, row);
    expect(says()).toEqual(['Silo', 'S2 E5 · Up next']);
    expect(goingWords(next as HeroItem).called).toBe('The Way Out');
    act(() => r.update(<Card item={{id: 'x', type: 'show', showId: 'sh', showTitle: 'Silo', title: 'Silo', season: 2, episode: 6, episodeTitle: null, upNext: true, away: true} as HeroItem} onPress={() => {}} {...row} />));
    expect(says()).toEqual(['Silo', 'S2 E6 · Up next']);
  });
  test('a show on a poster shelf says nothing the poster does not', () => {
    show({type: 'show', cover: '/img/abc'});
    expect(says()).toEqual([undefined, undefined]);
  });
  const read = () => plain(r.root.findByType(Focusable).props.accessibilityLabel);
  test('who it is from: each on a line of its own, one line is wider than a poster', () => {
    show({cover: '/img/abc', meta: 'From Dana and Avi', hh: {key: 'k', from: [{id: 'd', name: 'Dana', at: 2}, {id: 'a', name: 'Avi', at: 1}]} as never}, {caption: true});
    expect(plain(face().props.sub)).toBe('From Dana\nand Avi');
    expect(read()).toBe('Silo, From Dana and Avi, on the server');
  });
  test('TalkBack reads every card, one whose picture says it all too', () => {
    show({type: 'show', cover: '/img/abc'});
    expect(read()).toBe('Silo, on the server');
    act(() => r.unmount());
    show({id: 'e4', showId: 'sh', showTitle: 'Silo', title: 'Truth', season: 2, episode: 4}, row);
    expect(read()).toBe('Silo, S2 E4');
  });
});

describe('a picture that does not come', () => {
  const say = (what: string, e: object) => {
    const {uri} = face().props;
    act(() => face().props[what]({nativeEvent: {uri, shown: uri, ...e}}));
  };
  test('is said to the server once; a title nobody has a poster of is no fault, and its name stays here', () => {
    const said = jest.spyOn(usage, 'trackError').mockImplementation(() => {});
    show({cover: '/img/abc'});
    say('onImageFailed', {error: 'x', tries: 1, tile: false});
    say('onImageFailed', {error: 'x', tries: 2, tile: true});
    expect(said.mock.calls).toEqual([['image /img/abc?w=256: x']]);
    act(() => r.unmount());
    show({imdbId: 'tt7654321', type: 'movie', cover: null});
    say('onImageFailed', {error: 'x', tries: 1, tile: false});
    expect(said).toHaveBeenCalledTimes(1);
    said.mockRestore();
  });
  test('the server went away and is back: the card asks at once, not when its next round comes', () => {
    show({cover: '/img/abc'});
    expect(mockHeard.has('welcome')).toBe(false); // (a card with its picture listens to nothing)
    say('onImageFailed', {error: 'x', tries: 3, tile: true});
    expect(plain(face().props.tileTitle)).toBe('Silo');
    act(() => mockHeard.get('welcome')?.());
    expect(mockAgain).toHaveBeenCalledTimes(1);
    expect(plain(face().props.tileTitle)).toBe('Silo'); // (its name stands until the picture is there)
    say('onImageLoaded', {});
    expect(face().props.tileTitle).toBeUndefined();
    expect(mockHeard.has('welcome')).toBe(false);
  });
});
