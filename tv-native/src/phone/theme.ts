// The phone app's one theme: every colour, size, kind of text and time. They are the website's at phone
// width (public/css/n/tokens.css, kit.css); a css pixel there is a dp here.
import {Easing, Platform, StyleSheet} from 'react-native';
import {colors as shared, track} from '../theme';

export {track};

export const colors = {
  bg: shared.bg,
  bgRaised: shared.bgRaised,
  // the ground of a picture that has not arrived
  picture: shared.picture,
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
  accent: shared.accent,
  good: shared.good,
  bad: shared.bad,
  star: shared.star,
  // a switch that is on
  on: '#2fb98a',
  // glass, without a blur: a phone cannot pay for one over moving pictures, so it is fuller
  glass: 'rgba(22,20,38,0.72)',
  bar: 'rgba(12,11,22,0.94)',
  // panels: a sheet, a toast
  panel: '#151425',
  toast: '#1b1930',
  // the page behind a sheet
  scrim: 'rgba(4,4,9,0.62)',
};

/** A ramp in a `experimental_backgroundImage`. */
export const ramp = {
  glass: 'linear-gradient(180deg, rgba(38,34,62,0.60), rgba(18,16,32,0.72))',
  panel: 'linear-gradient(180deg, #1c1a2d, #131220)',
  // the top of a page, so the words up there read over any picture
  top: 'linear-gradient(180deg, rgba(7,7,13,0.74), rgba(7,7,13,0.34) 55%, rgba(7,7,13,0))',
  // the lower part of a card, under its track
  cardFoot: 'linear-gradient(0deg, rgba(7,7,13,0.72), rgba(7,7,13,0) 40%)',
  track: `linear-gradient(90deg, ${track.colors.map((c, i) => `${c} ${track.stops[i] * 100}%`).join(', ')})`,
};

/** The edge of a piece of glass: a hairline all round, brighter along its top. */
export const edge =
  Platform.OS === 'android' && Number(Platform.Version) < 29
    ? {borderWidth: 1, borderColor: 'rgba(226,222,255,0.14)'}
    : {boxShadow: 'inset 0 1px 0 0 rgba(255,255,255,0.18), inset 0 0 0 1px rgba(226,222,255,0.10)'};

export const radius = {picture: 14, button: 17, small: 13, mark: 9, panel: 24};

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
  buttonSheet: 52,
  iconButton: 46,
  field: 52,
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
  sheet: {color: colors.text, fontSize: 21.5, lineHeight: 26, fontWeight: '700', letterSpacing: -0.4},
  menu: {color: colors.text, fontSize: 17.5, lineHeight: 24, fontWeight: '700', letterSpacing: -0.35},
  row: {color: colors.text, fontSize: 19, lineHeight: 24, fontWeight: '700', letterSpacing: -0.35},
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
