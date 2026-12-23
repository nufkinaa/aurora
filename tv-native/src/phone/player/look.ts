// The measures of what lies over a film: the website's player at phone width (public/css/n/player.css).
import {useWindowDimensions} from 'react-native';
import {EdgeInsets, useSafeAreaFrame, useSafeAreaInsets} from 'react-native-safe-area-context';
import {edge, radius} from '../theme';

/** Glass over a moving picture: it cannot blur what is under it, so it is nearly closed. */
export const GLASS = {backgroundColor: 'rgba(21,19,37,0.92)', borderRadius: radius.button, ...edge} as const;
// a small button on such glass
export const FILL = 'rgba(226,222,255,0.14)';
/** Words that stand on the picture itself. */
export const ON_FILM = {color: '#ffffff', textShadowColor: 'rgba(0,0,0,0.7)', textShadowOffset: {width: 0, height: 1}, textShadowRadius: 6} as const;
export const SUB_INK = '#d9d7e8';

const SHADE = '4,4,9';
export const shade = {
  // one even shade: white keys in the middle must read on snow
  even: `rgba(${SHADE},0.42)`,
  top: `linear-gradient(180deg, rgba(${SHADE},0.78), rgba(${SHADE},0.5) 43%, rgba(${SHADE},0))`,
  foot: `linear-gradient(0deg, rgba(${SHADE},0.86), rgba(${SHADE},0.66) 50%, rgba(${SHADE},0.3) 82%, rgba(${SHADE},0))`,
  // behind a screen that says what went wrong
  closed: 'rgba(5,5,11,0.86)',
};
export const SHADE_TOP = 150;

// a key: what a thumb hits, and its drawing
export const KEY = 52;
export const KEY_ICON = 27;
export const BIG = {jump: 64, jumpIcon: 36, play: 84, playIcon: 54, ring: 104};
export const LINE = {touch: 44, tall: 34, line: 5, dot: 16, thumb: 144};
export const FADE = {in: 200, out: 260};
/** How much of the screen a panel takes at most, upright. */
export const SHARE = 0.68;

/** The edges as they will be the other way round: the camera's side goes with the phone. */
const turned = (safe: EdgeInsets, wide: boolean): EdgeInsets => {
  const camera = wide ? safe.top : Math.max(safe.left, safe.right);
  return wide ? {top: 0, bottom: safe.bottom, left: camera, right: 0} : {top: camera, bottom: safe.bottom, left: 0, right: 0};
};

/** Where things stand. `deck`: how high the controls at the foot are; news, skip and cards rest on it,
 *  whether the controls show or not, so nothing moves under a finger. */
export const usePlace = () => {
  const {width, height, fontScale} = useWindowDimensions();
  const wide = width > height;
  // (the edges are told a moment after the turn: until then nothing may stand where it will not stay)
  const told = useSafeAreaInsets();
  const frame = useSafeAreaFrame();
  const safe = frame.width > frame.height === wide ? told : turned(told, wide);
  const side = 16 + Math.max(safe.left, safe.right);
  return {
    width,
    height,
    fontScale,
    wide,
    side,
    top: safe.top + (wide ? 6 : 8),
    foot: safe.bottom + (wide ? 4 : 8),
    deck: safe.bottom + (wide ? 100 : 116),
    safe,
    /** a panel beside the film */
    panel: Math.min(372, width - 2 * side),
  };
};
export type Place = ReturnType<typeof usePlace>;
