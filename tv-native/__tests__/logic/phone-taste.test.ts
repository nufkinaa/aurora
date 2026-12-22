// The phone's "Swipe your taste" (src/phone/tasteSwipe.ts): what a drag on the card answers,
// where it flies, the card's size, the Edit list's grid. The queue itself is tasteSession.ts
// (taste-session.test.ts).
import {
  cardLabel,
  cardMeta,
  cardSize,
  DIST_X,
  DIST_Y,
  editPool,
  endWords,
  flyTo,
  keyOf,
  likedEntry,
  lovedLine,
  shuffled,
  stampLevels,
  swipeVerdict,
} from '../../src/phone/tasteSwipe';

describe('a drag on the card', () => {
  test('far enough right is Love, left is Not for me, up is Haven’t seen', () => {
    expect(swipeVerdict({dx: DIST_X + 1, dy: 0})).toBe('love');
    expect(swipeVerdict({dx: -(DIST_X + 1), dy: 10})).toBe('nope');
    expect(swipeVerdict({dx: 5, dy: -(DIST_Y + 1)})).toBe('skip');
  });
  test('not far enough, and not flung: back to the middle', () => {
    expect(swipeVerdict({dx: DIST_X - 1, dy: 0})).toBeNull();
    expect(swipeVerdict({dx: 0, dy: -(DIST_Y - 1)})).toBeNull();
    expect(swipeVerdict({dx: 0, dy: 200})).toBeNull(); // down answers nothing (the site's too)
    expect(swipeVerdict({dx: 0, dy: 0})).toBeNull();
  });
  test('a fast flick counts from 30 px on; a slow one or a shorter one does not', () => {
    expect(swipeVerdict({dx: 40, dy: 0, vx: 0.8})).toBe('love');
    expect(swipeVerdict({dx: -40, dy: 0, vx: -0.8})).toBe('nope');
    expect(swipeVerdict({dx: 0, dy: -40, vy: -0.8})).toBe('skip');
    expect(swipeVerdict({dx: 40, dy: 0, vx: 0.3})).toBeNull();
    expect(swipeVerdict({dx: 20, dy: 0, vx: 2})).toBeNull();
  });
  test('a diagonal: sideways only when mostly sideways, up only when more up than sideways', () => {
    expect(swipeVerdict({dx: 120, dy: -230})).toBe('skip'); // 120 < 0.6 × 230: not a Love
    expect(swipeVerdict({dx: 150, dy: -200})).toBe('love'); // 150 ≥ 0.6 × 200
    expect(swipeVerdict({dx: 120, dy: 230})).toBeNull(); // mostly down: nothing
  });
  test('a touch the system took (the back gesture, a call) answers nothing', () => {
    expect(swipeVerdict({dx: 300, dy: 0}, true)).toBeNull();
  });
  test('the stamps grow with the drag; HAVEN’T SEEN only while the drag is nearly straight up', () => {
    expect(stampLevels(DIST_X / 2, 0)).toEqual({love: 0.5, nope: 0, skip: 0});
    expect(stampLevels(-DIST_X * 3, 0)).toEqual({love: 0, nope: 1, skip: 0});
    expect(stampLevels(10, -DIST_Y)).toEqual({love: 10 / DIST_X, nope: 0, skip: 1});
    expect(stampLevels(80, -DIST_Y).skip).toBe(0);
  });
  test('an answered card flies off the side it went (the screen at least 600 wide), skip flies up', () => {
    expect(flyTo('love', {dx: 130, dy: 20}, 411, 923)).toEqual({x: 600, y: 30, rotate: 24});
    expect(flyTo('nope', null, 800, 400)).toEqual({x: -800, y: 0, rotate: -24});
    const up = flyTo('skip', {dx: 10, dy: -120}, 411, 923);
    expect(up.y).toBe(-923);
    expect(up.x).toBe(15);
  });
});

describe('the card and its words', () => {
  test('2:3, as tall as the stage lets it, never past 640; a narrow stage limits by width', () => {
    expect(cardSize(379, 520)).toEqual({w: 346, h: 520});
    expect(cardSize(1000, 900)).toEqual({w: 426, h: 640});
    expect(cardSize(300, 600)).toEqual({w: 300, h: 450});
    expect(cardSize(0, 0)).toEqual({w: 0, h: 0});
  });
  test('the line under the title: year · Film / Series · two genres', () => {
    expect(cardMeta({year: 2019, type: 'movie', genres: ['Drama', 'Crime', 'Thriller']})).toBe('2019 · Film · Drama · Crime');
    expect(cardMeta({type: 'show'})).toBe('Series');
    expect(cardLabel({title: 'Dune', year: 2021})).toMatch(/^Dune \(2021\)\. Drag right: love/);
  });
  test('the round’s end, in the site’s words', () => {
    const t = {love: 10, nope: 8, skip: 6};
    expect(endWords(24, t, false)).toEqual({glyph: '✨', title: '24 answers — Home is already using them', tally: '♥ 10 loved · ✕ 8 not for you · 6 not seen', keepGoing: true});
    const dry = endWords(5, t, true);
    expect(dry.title).toBe("That's every title we had for you");
    expect(dry.keepGoing).toBe(false);
  });
});

describe('Edit list', () => {
  const cat = (n: number, cover = true) => ({imdbId: `tt${n}`, title: `C${n}`, cover: cover ? `/c${n}.jpg` : null});
  const lib = (n: number) => ({id: `lib${n}`, title: `L${n}`, cover: `/l${n}.jpg`});
  test('the loved titles first (picture or not), then the catalogue with a library title every fifth', () => {
    const pool = editPool([{imdbId: 'tt1', title: 'Loved', poster: '/p.jpg'}, {id: 'lib9', title: 'Mine'}], [1, 2, 3, 4, 5, 6].map(n => cat(n)), [lib(1), lib(9), lib(2)]);
    expect(pool.map(keyOf)).toEqual(['tt1', 'lib9', 'tt2', 'tt3', 'tt4', 'tt5', 'lib1', 'tt6', 'lib2']);
    expect(pool[0].cover).toBe('/p.jpg'); // the picker's picture stands in for a cover
  });
  test('no title twice, no catalogue tile without a picture, 120 at most', () => {
    const many = Array.from({length: 200}, (_, i) => cat(i + 10));
    expect(editPool([], [cat(1, false), cat(2), cat(2)], []).map(keyOf)).toEqual(['tt2']);
    expect(editPool([], many, []).length).toBe(120);
  });
  test('the count line, and what one tap saves', () => {
    expect(lovedLine(0)).toBe('tap everything you love');
    expect(lovedLine(3)).toBe('3 loved');
    expect(likedEntry({imdbId: 'tt1', title: 'X', cover: '/x.jpg', year: 2000})).toEqual({id: undefined, imdbId: 'tt1', title: 'X'});
  });
  test('shuffled keeps every title and leaves the original alone', () => {
    const a = [1, 2, 3, 4, 5];
    let i = 0;
    const b = shuffled(a, () => [0.1, 0.9, 0.5, 0.3][i++ % 4]);
    expect(a).toEqual([1, 2, 3, 4, 5]);
    expect([...b].sort()).toEqual(a);
  });
});
