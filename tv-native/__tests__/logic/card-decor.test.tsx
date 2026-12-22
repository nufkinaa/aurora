// The poster card: what it hands the native view that draws it (textMode, t1..t3, tags, pct,
// the tile's title), and that the native side reads every piece of the styles it is handed.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {HeroItem} from '../../src/api';
import {boxOf, buildDecor, textOf} from '../../src/cardDecor';

declare const __dirname: string;
const fs = require('fs');
const path = require('path');

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;

// the card's own output only: the Focusable is a host that renders its children, then its overlay
jest.mock('../../src/components/Focusable', () => {
  const R = require('react');
  return {
    __esModule: true,
    default: (p: {children?: unknown; focusOverlay?: unknown}) => R.createElement('Focusable', p, p.children, p.focusOverlay),
  };
});
jest.mock('../../src/overlay', () => ({openPeek: () => {}}));
jest.mock('react-native/Libraries/StyleSheet/processBoxShadow', () => ({__esModule: true, default: (s: unknown) => [{raw: s}]}));
jest.mock('react-native/Libraries/StyleSheet/processBackgroundImage', () => ({__esModule: true, default: (s: unknown) => [{raw: s}]}));

import Card from '../../src/components/Card';

type Props = Record<string, unknown>;
const DAY = 24 * 3600 * 1000;
const item = (o: Record<string, unknown>) => ({poster: `https://art.example/${o.id}.jpg`, ...o}) as unknown as HeroItem;
const mount = (it: HeroItem, props: Props = {}) => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<Card item={it} index={0} onPress={() => {}} {...props} />);
  });
  const views = () => r.root.findAll(n => (n.type as unknown) === 'AuroraNative').map(n => n.props as Props);
  return {
    r,
    art: () => views().find(v => !v.brighten)!,
    focus: () => views().find(v => v.brighten)!,
  };
};
/** What the art view is told to draw, without the picture. */
const says = (it: HeroItem, props: Props = {}) => {
  const {art, focus} = mount(it, props);
  const a = art();
  return {
    mode: a.textMode,
    words: [a.t1, a.t2, a.t3].filter(x => x !== undefined),
    isNew: !!a.tagNew,
    kind: a.tagKind,
    pct: a.pct,
    x: !!focus().xGlyph,
    decor: a.decor !== undefined,
  };
};
const none = {mode: undefined, words: [], isNew: false, kind: undefined, pct: undefined, x: false, decor: false};

test('a plain poster: a picture and nothing else, no decor', () => {
  expect(says(item({id: 'a', title: 'Heat', type: 'movie'}))).toEqual(none);
});

test('the kind pill follows the item type', () => {
  expect(says(item({id: 'a', title: 'Arrival', type: 'movie'}), {showKind: true})).toEqual({...none, kind: 'film', decor: true});
  expect(says(item({id: 'b', title: 'Severance', type: 'show'}), {showKind: true})).toEqual({...none, kind: 'series', decor: true});
});

test('NEW for a week, and not once started', () => {
  const fresh = {id: 'a', title: 'Dune', type: 'movie', addedAt: Date.now() - DAY};
  expect(says(item(fresh)).isNew).toBe(true);
  expect(says(item({...fresh, addedAt: Date.now() - 8 * DAY})).isNew).toBe(false);
  expect(says(item({...fresh, progress: {position: 1, duration: 100, finished: false}})).isNew).toBe(false);
});

test('landscape cards are labelled: a title, or the show over its episode', () => {
  expect(says(item({id: 'a', title: 'Heat', type: 'movie'}), {wide: true})).toEqual({...none, mode: 'label', words: ['Heat'], decor: true});
  const ep = {id: 'e', title: 'Good News About Hell', type: 'episode', showId: 'sev', showTitle: 'Severance', season: 1, episode: 1};
  expect(says(item(ep), {wide: true}).words).toEqual(['Severance', 'S1 E1 · Good News About Hell']);
  expect(says(item({...ep, showTitle: undefined}), {wide: true}).words).toEqual(['S1 E1 · Good News About Hell']);
  // an "up next" poster is labelled too
  expect(says(item({...ep, upNext: true})).mode).toBe('labelEp');
});

test('Continue Watching: the frame card says what is left, with its bar and the ✕', () => {
  const ep = item({id: 'e', title: 'The We We Are', type: 'episode', showId: 'sev', showTitle: 'Severance', season: 1, episode: 9, progress: {position: 600, duration: 3000, finished: false}});
  expect(says(ep, {wide: true, frame: true, onRemove: () => {}})).toEqual({
    mode: 'frameEp',
    words: ['Severance', 'S1 E9 · The We We Are', '▶  40 min left'],
    isNew: false,
    kind: undefined,
    pct: 20,
    x: true,
    decor: true,
  });
});

test('no picture: the tile, with the title, at once', () => {
  const {art} = mount({id: 'q', title: 'No Art', type: 'movie'} as HeroItem);
  expect(art()).toMatchObject({tile: true, tileTitle: 'No Art', decor: expect.any(String)});
});

test('the tile title arrives when native gives up on the picture, and goes when it asks again', () => {
  const {art} = mount(item({id: 'a', title: 'Arrival', type: 'movie'}));
  const uri = art().uri;
  expect(art().tileTitle).toBeUndefined();
  act(() => (art().onImageFailed as (e: unknown) => void)({nativeEvent: {uri, error: 'x', tries: 3, tile: true, parked: false}}));
  expect(art().tileTitle).toBe('Arrival');
  act(() => (art().onImageRetry as (e: unknown) => void)({nativeEvent: {uri}}));
  expect(art().tileTitle).toBeUndefined();
});

describe('household cards', () => {
  const LRM = '‎'; // every word starts at the left, a Hebrew title too
  const dune = {id: 'm8', title: 'Dune', type: 'movie', meta: 'From Dana'};
  test('the line is drawn only where the shelf asks for it, in three lines that always take three', () => {
    expect(says(item(dune)).mode).toBeUndefined();
    expect(says(item({...dune, meta: 'From Dana and Avi'}), {caption: true}).words).toEqual([`${LRM}Dune`, `${LRM}From Dana`, `${LRM}and Avi`]);
    expect(says(item(dune), {caption: true}).words).toEqual([`${LRM}Dune`, `${LRM}From Dana`, '\u00a0']);
  });
  test('a recommendation not looked at yet carries NEW', () => {
    const hh = {key: 'tt1', from: [{id: 'd', name: 'Dana', at: 1}]};
    expect(says(item({...dune, hh: {...hh, unseen: true}}), {caption: true}).isNew).toBe(true);
    expect(says(item({...dune, hh: {...hh, unseen: false}}), {caption: true}).isNew).toBe(false);
  });
  test('the Show all tile is not a title: its own control id, no hold-OK sheet, no card view', () => {
    const {r} = mount({id: '__household_all', title: 'Show all recommended', cta: true} as HeroItem, {showKind: true});
    const f = r.root.findAll(n => (n.type as unknown) === 'Focusable')[0].props;
    expect(f.uiId).toBe('home.hh.all');
    expect(f.onLongPress).toBeUndefined();
    expect(r.root.findAll(n => (n.type as unknown) === 'AuroraNative')).toHaveLength(0);
  });
});

test('every piece of the decor is read by the Kotlin side', () => {
  const p = {color: () => 1, boxShadow: () => [1], backgroundImage: () => [1]};
  const d = JSON.parse(buildDecor({}, () => ({}), p, {size: 1, film: '', series: ''}));
  const kt = fs.readFileSync(path.join(__dirname, '..', '..', 'android/app/src/main/java/com/auroratv/ui/card/CardDecor.kt'), 'utf8');
  for (const k of Object.keys(d)) if (k !== 'v') expect(kt).toContain(`optJSONObject("${k}")`);
  for (const k of [...Object.keys(textOf({}, p)), ...Object.keys(boxOf({}, p))]) expect(kt).toContain(`"${k}"`);
});

test("the native film glyph is Icon.tsx's", () => {
  const read = (p: string): string => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');
  const film = /case 'film':\s*return <Path d="([^"]+)"/.exec(read('src/components/Icon.tsx'))![1];
  expect(read('android/app/src/main/java/com/auroratv/ui/card/CardStamps.kt')).toContain(`const val FILM_D = "${film}"`);
});
