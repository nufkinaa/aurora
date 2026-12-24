// The phone app's one theme: every colour, size, kind of text and time. They are the website's at phone
// width (public/css/n/tokens.css, kit.css); a css pixel there is a dp here.
import {Easing, Platform, StyleSheet} from 'react-native';
import {colors as shared, tight, track} from '../theme';

export {tight, track};

export const colors = {
  bg: shared.bg,
  // the ground of a picture that has not arrived
  picture: shared.picture,
  rim: shared.rim,
  text: shared.text,
  textDim: shared.textDim,
  textFaint: shared.textFaint,
  // words over a title's picture
  onPicture: '#dcdaea',
  line: 'rgba(214,210,255,0.10)',
  fill: 'rgba(226,222,255,0.08)',
  fillStrong: 'rgba(226,222,255,0.14)',
  // the one white button of a screen, and what is written on it
  primary: '#ffffff',
  onPrimary: '#0b0a16',
  // the planet's edge, where nothing lights it
  edgeLine: 'rgba(226,222,255,0.42)',
  accent: shared.accent,
  good: shared.good,
  bad: shared.bad,
  star: shared.star,
  // a switch that is on
  on: '#2fb98a',
  // clear glass, without a blur: a phone cannot pay for one over moving pictures
  glass: 'rgba(178,180,255,0.12)',
  bar: '#0c0b16',
  // panels: a sheet, a toast
  panel: '#151425',
  toast: '#1b1930',
  // a field that stays while the page scrolls behind it
  over: 'rgba(38,34,62,0.96)',
  // the page behind a sheet
  scrim: 'rgba(4,4,9,0.62)',
};

/** A ramp in a `experimental_backgroundImage`. */
export const ramp = {
  panel: 'linear-gradient(180deg, #1c1a2d, #131220)',
  // the top of a page, so the words up there read over any picture
  top: 'linear-gradient(180deg, rgba(7,7,13,0.78), rgba(7,7,13,0.46) 58%, rgba(7,7,13,0))',
  // the same over a title's own picture, however pale: a button stands there too
  over: 'linear-gradient(180deg, rgba(7,7,13,0.80), rgba(7,7,13,0.62) 58%, rgba(7,7,13,0))',
  // behind the clock, while the bar is away
  clock: 'linear-gradient(180deg, rgba(7,7,13,0.94), rgba(7,7,13,0.80) 62%, rgba(7,7,13,0))',
  // a title's page: many words over its picture
  deep: 'linear-gradient(0deg, rgba(7,7,13,0.94) 6%, rgba(7,7,13,0.74) 34%, rgba(7,7,13,0.48) 52%, rgba(7,7,13,0) 80%)',
  // under words that stand beside a picture
  beside: 'linear-gradient(90deg, rgba(7,7,13,0.82), rgba(7,7,13,0.46) 34%, rgba(7,7,13,0) 64%)',
  // the lower part of a card, under its track
  cardFoot: 'linear-gradient(0deg, rgba(7,7,13,0.72), rgba(7,7,13,0) 40%)',
  // where a still from a film would be, when there is none
  still: 'linear-gradient(160deg, #2b3f5e, #1c2036 48%, #37253a)',
  track: `linear-gradient(90deg, ${track.colors.map((c, i) => `${c} ${track.stops[i] * 100}%`).join(', ')})`,
};

/** The edge of a piece of glass: a hairline all round, brighter along its top. */
export const edge =
  Platform.OS === 'android' && Number(Platform.Version) < 29
    ? {borderWidth: 1, borderColor: 'rgba(226,222,255,0.16)'}
    : {boxShadow: 'inset 0 1px 0 0 rgba(255,255,255,0.30), inset 0 0 0 1px rgba(226,222,255,0.12)'};

// (the website's corners are squircles of 14, 17 and 24; round ones look like them a little smaller)
export const radius = {picture: 12, button: 14, small: 11, mark: 8, ask: 16, panel: 22};

export const space = {
  // from the sides of the screen
  page: 18,
  // between cards
  gap: 11,
  // under a row of titles
  row: 28,
};

export const size = {
  // the smallest thing a finger is asked to hit
  tap: 44,
  button: 54,
  buttonSmall: 42,
  iconButton: 46,
  field: 52,
  // the one field of a question on the door
  ask: 58,
  // a line of settings, a line of a menu
  line: 68,
  menuLine: 54,
  // the bar at the top and the dock at the foot, without the system's own strips
  bar: 58,
  dock: 64,
  // how far the horizon falls from the middle to the sides
  bend: 13,
  track: 4,
  // cards, as shares of the window's width
  poster: 0.305,
  wide: 0.66,
};

/** Kinds of text. Weights: 400, 600 and 700 are the ones there are. */
export const type = StyleSheet.create({
  page: {color: colors.text, fontSize: 31, lineHeight: 36, fontWeight: '700', letterSpacing: -1.05},
  // a question on the door
  ask: {color: colors.text, ...tight(28.8, 33), fontWeight: '700', letterSpacing: -1, textAlign: 'center'},
  sheet: {color: colors.text, fontSize: 21.5, lineHeight: 26, fontWeight: '700', letterSpacing: -0.4},
  menu: {color: colors.text, fontSize: 17.5, lineHeight: 24, fontWeight: '700', letterSpacing: -0.35},
  row: {color: colors.text, fontSize: 18.9, lineHeight: 24, fontWeight: '700', letterSpacing: -0.42},
  // the one big fact under a title's name
  fact: {color: colors.text, fontSize: 26, lineHeight: 31, fontWeight: '700', letterSpacing: -0.75},
  button: {color: colors.text, fontSize: 16.3, lineHeight: 22, fontWeight: '600', letterSpacing: -0.1},
  buttonSmall: {color: colors.text, fontSize: 15.2, lineHeight: 20, fontWeight: '600', letterSpacing: -0.1},
  // a line of settings, of a menu, a card's name
  name: {color: colors.text, fontSize: 16.6, lineHeight: 24, fontWeight: '600', letterSpacing: -0.1},
  body: {color: colors.textDim, fontSize: 16, lineHeight: 24},
  small: {color: colors.textFaint, fontSize: 14.8, lineHeight: 21},
  // under an icon; on a picture's mark; in the dock
  tiny: {color: colors.text, fontSize: 12.5, lineHeight: 16, fontWeight: '600'},
});

/** How far the phone's own text size may stretch a word that lives in a box of fixed height. */
export const FIXED = 1.25;

export const motion = {in: 320, out: 200, press: 90, screen: 260, dawn: 900};
export const EASE = Easing.bezier(0.22, 0.8, 0.24, 1);

/** Something that cannot be used now. */
export const DISABLED = 0.45;
