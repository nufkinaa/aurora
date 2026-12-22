// Where everything stands in the year's show, and how big it is said, for one screen: a TV, a phone, a phone
// on its side. The pictures under it were baked for a TV (tools/gen_night.py), 960 wide.
import type {TextStyle} from 'react-native';
import theme from '../../theme';
import {FAMILY} from '../../typeface';

const {fontSize, spacing} = theme;
type Box = {left: number; right: number; top: number; height: number};
type Words = 'title' | 'long' | 'small' | 'line' | 'unit' | 'saying' | 'name' | 'about' | 'label';

export type Look = {
  width: number;
  height: number;
  // the planet: the highest point of its edge, how far that falls to the sides, the highest ray over it, and
  // how deep the rays' feet stand behind it
  crest: number;
  fall: number;
  tall: number;
  under: number;
  // the size of the sun's glow; 0: there is no sun
  sun: number;
  // the widest the words may be
  room: number;
  // a picture stands beside its words, not over them
  beside: boolean;
  // the gap under a piece: a big one, a middle one, a small one
  gap: [number, number, number];
  text: Record<Words, TextStyle>;
  // how far the phone's own text size may stretch the show (a TV has none)
  grow?: number;
  huge: number;
  climb: {height: number; width: number; gap: number};
  week: {height: number; width: number; gap: number};
  nights: {width: number; height: number; wide: boolean};
  sign: {width: number; height: number};
  slot: number;
  // the posters that stand on the planet: the middle one, how wide they are, how far the others stand from it
  stand: {x: number; top: number; first: number; side: number; off: number; col: number};
  // where the words of the pages with those posters are, and of all the others
  box: {page: Box; top: Box; podium: Box};
};

/** The planet's edge at a place across the screen. */
export const edgeAt = ({crest, fall, width}: Look, x: number) => crest + fall * (2 * (x / width) - 1) ** 2;
export const boxOf = (l: Look, id: string) => (id === 'top' ? l.box.top : id === 'podium' ? l.box.podium : l.box.page);

const words = (size: number, line: number, letter = 0, weight: TextStyle['fontWeight'] = '700'): TextStyle => ({fontFamily: FAMILY, fontSize: size, lineHeight: line, letterSpacing: letter, fontWeight: weight});

export const tvLook = (width: number, height: number): Look => {
  const k = width / 960;
  const crest = height - 88 * k;
  const across = {left: spacing.pageX, right: spacing.pageX, top: spacing.pageY};
  return {
    width, height, crest,
    fall: 56 * k,
    tall: 245 * k,
    under: 18 * k,
    sun: 128,
    room: width - spacing.pageX * 2,
    beside: false,
    gap: [spacing.lg, spacing.md, spacing.sm],
    text: {
      title: words(fontSize.hero * 1.2, 53, -1.6),
      long: words(34, 39, -0.9),
      small: words(17, 23, 0, '600'),
      line: words(fontSize.row, 28, 0, '400'),
      unit: words(30, 37, -0.7),
      saying: words(fontSize.row, 27, 0, '600'),
      name: words(19, 25),
      about: words(fontSize.body, 22, 0, '400'),
      label: words(fontSize.small, 19, 0, '600'),
    },
    huge: 150,
    climb: {height: 130, width: 36, gap: 10},
    week: {height: 84, width: 22, gap: 12},
    nights: {width: width - spacing.pageX * 2, height: 220 * k, wide: true},
    sign: {width: 460, height: 130},
    slot: 52,
    stand: {x: width / 2, top: 152 * k, first: 140 * k, side: 112 * k, off: 200 * k, col: 190 * k},
    box: {
      page: {...across, height: crest - 12 * k - spacing.pageY},
      top: {...across, height: crest - 232 * k - spacing.pageY},
      podium: {...across, height: 136 * k - spacing.pageY},
    },
  };
};

const FOOT = {tall: 68, flat: 50}; // the row of buttons on the planet
/** `top` and `bottom`: the strips the phone keeps for itself. */
export const phoneLook = (width: number, height: number, top: number, bottom: number, side = 0): Look => {
  const beside = width > height;
  const page = 18 + side;
  const fall = beside ? 30 : 40;
  const crest = height - bottom - (beside ? FOOT.flat : FOOT.tall) - fall;
  const tall = height * (beside ? 0.7 : 0.62);
  const room = Math.min(width - page * 2, beside ? 860 : 560);
  const pad = (width - room) / 2;
  const head = top + (beside ? 12 : 54); // (the cross stands up there)
  const across = {left: pad, right: pad, top: head};
  const text: Look['text'] = beside
    ? {
        title: words(33, 35, -1.2), long: words(25, 28, -0.7), small: words(15, 21, 0, '600'), line: words(16, 22, 0, '400'), unit: words(23, 27, -0.5),
        saying: words(16.6, 22, -0.1, '600'), name: words(16, 21), about: words(14.6, 19, 0, '400'), label: words(13, 17, 0, '600'),
      }
    : {
        title: words(43, 45, -1.8), long: words(30, 33, -1), small: words(17.3, 24, 0, '600'), line: words(17.3, 25, 0, '400'), unit: words(29, 34, -0.8),
        saying: words(18.4, 25, -0.2, '600'), name: words(17, 23), about: words(15.7, 22, 0, '400'), label: words(13.8, 18, 0, '600'),
      };
  const first = beside ? Math.min(118, (crest - 74) / 1.5) : Math.min(width * 0.32, 150);
  const top1 = beside ? Math.min(150, (crest - 16) / 1.5) : Math.min(width * 0.62, height * 0.29);
  const x = beside ? width * 0.31 : width / 2;
  return {
    width, height, crest, fall,
    tall,
    under: tall * 0.09,
    sun: 118,
    room,
    beside,
    gap: beside ? [14, 10, 6] : [24, 18, 12],
    text,
    grow: 1.15,
    huge: beside ? 96 : 144,
    climb: {height: Math.round(height * (beside ? 0.38 : 0.26)), width: 22, gap: 8},
    week: {height: beside ? 100 : 92, width: 27, gap: 12},
    nights: beside ? {width: room * 0.5, height: crest - head - 34, wide: true} : {width: room, height: Math.min(room * 0.95, height * 0.38), wide: false},
    sign: beside ? {width: room * 0.4, height: crest - head - 60} : {width: Math.min(300, room), height: Math.min(210, height * 0.25)},
    slot: beside ? 40 : 52,
    stand: {x, top: top1, first, side: first * 0.8, off: first * (beside ? 1.12 : 0.98), col: first * (beside ? 1.05 : 0.94)},
    box: {
      page: {...across, height: crest - 16 - head},
      top: beside ? {left: x + top1 / 2 + 30, right: page, top: head, height: crest - 16 - head} : {...across, height: crest - top1 * 1.5 - 14 - head},
      podium: beside ? {left: x + first * 1.8 + 24, right: page, top: head, height: crest - 16 - head} : {...across, height: crest - first * 1.5 - 84 - head},
    },
  };
};
