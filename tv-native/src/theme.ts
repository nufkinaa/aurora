// The TV app's one theme: every colour, size, type step, curve and time. The views drawn in Kotlin
// read it too (nativeUi.ts hands it over).
import { Easing, useWindowDimensions } from "react-native";
import { useCanvas } from "./canvas";
export const colors = {
  bg: "#07070d",
  bgRaised: "#0c0c16",
  // the ground of a picture that has not arrived
  picture: "#13121f",
  // the hairline round a picture: a dark one keeps its shape on the dark page
  rim: "rgba(255,255,255,0.12)",
  // dark glass, over a picture or over the page: never a blur, a TV cannot afford one
  surface: "rgba(20,18,36,0.86)",
  surfaceHover: "rgba(40,37,66,0.92)",
  line: "rgba(226,222,255,0.12)",
  glass: "rgba(12,12,22,0.94)",
  text: "#f4f3fa",
  textDim: "#bdbbcf",
  textFaint: "#9492a8",
  accent: "#9d8cff",
  accentStrong: "#7b66ff",
  // under what somebody picked: a word, or a poster that still shows through
  chosen: "rgba(88,70,190,0.8)",
  progress: "#6ff0b4",
  good: "#6ff0b4",
  bad: "#ff6f7d",
  focusRing: "#ffffff",
  star: "#ffd37a",
  // Film and series, on rows that mix the two.
  kindFilm: "#ffd37a",
  kindSeries: "#8fd9f0",
  black: "#000000",
  white: "#ffffff",
};

// The light along a title, from its start to its end: the same place always has the same colour
// (the website's --track). Bars and the horizon wear it.
export const track = {
  colors: ["#46f0a6", "#43d3c4", "#6f8dff", "#a56bff"],
  stops: [0, 0.35, 0.62, 1],
};

export const radius = { s: 8, m: 12, l: 20, pill: 999 };

// Nothing smaller: the faint text colour is below AA contrast at any size, so what is less important is
// told by colour, not size.
export const fontSize = {
  hero: 48,
  title: 27,
  row: 20,
  body: 16,
  small: 14,
};

/** Large words set tight. Android cuts a text off at its lines, and the tails of y, g, ק and ן hang out of
 *  one this low (padding does not help): the line is as high as they need, and the words stand where a line
 *  of `line` would have them. */
export const tight = (size: number, line: number) => {
  const lineHeight = Math.max(line, Math.ceil(1.12 * size));
  return {fontSize: size, lineHeight, marginVertical: (line - lineHeight) / 2};
};

// pageX and pageY are the TV's safe inset, near 5 % of the canvas: some sets crop the edges.
// contentLeft is the closed rail plus 12.
const spacing = {
  xs: 4, sm: 8, md: 14, lg: 20, xl: 32,
  pageX: 48, pageY: 27, contentLeft: 84,
};

// The left rail: closed, and open over the page. `feather` is how far its right edge bleeds into the page.
const nav = {
  rail: 72,
  railOpen: 246,
  feather: 72,
  body: "#090910",
  scrim: "#05050a",
  // the two lights that drift in the open panel
  hues: ["#5a3fd0", "#1f9f78"],
};

// The site's curve (--ease) and its two times, plus the slides of shelves and of Home's column.
export const motion = {
  ease: [0.2, 0.7, 0.2, 1] as const,
  fast: 160,
  med: 280,
  // the horizon's light travelling to another title's place, and the pictures crossing over
  horizon: 420,
  slide: { bounciness: 0, speed: 12 },
};
export const EASE = Easing.bezier(...motion.ease);

// The focused element: a ring that fades in, and a scale on a spring with a small overshoot. Quick enough
// for a held arrow (some 20 moves a second).
const focus = {
  borderWidth: 3,
  // a card's; an element that differs passes its own `scaleTo` (a full-width row 1.01)
  scale: 1.055,
  duration: motion.fast,
  spring: { tension: 180, friction: 14, restDisplacementThreshold: 0.001 },
};

// Words that lie on a picture: they read on a bright one too, and the picture need not be darker for it.
export const onPicture = {textShadowColor: 'rgba(3,3,10,0.8)', textShadowOffset: {width: 0, height: 0}, textShadowRadius: 9} as const;
// What a focused card wears besides its ring: a deep shadow.
export const cardAura = {shadow: '0 18px 36px rgba(0,0,0,0.6)'};

// The ground of a card without a picture, top to bottom.
export const card = {tile: ["#1b1930", "#100f1c"]};

// What a clipping container must leave around a focused card (its scale and shadow). Too much costs
// some height; too little cuts the ring. Nothing sideways: a clipped dark shadow does not show.
const CLEARANCE = {above: 28, below: 61};

// The margins that give the clearance back. A plain View can carry them; a recycled list cell cannot, so a
// vertical list spends the clearance as contentContainer padding and is that much taller.
const CANCEL = {top: -23, bottom: -53};

// Panels do not agree on a shape (canvas.tsx makes them all 1080 wide): the big blocks are
// shares of the window, never constants.
export const useTvMetrics = () => {
  // The logical canvas (canvas.tsx), or the window itself where there is none.
  const win = useWindowDimensions();
  const canvas = useCanvas();
  const width = canvas ? canvas.width : win.width;
  const height = canvas ? canvas.height : win.height;
  const short = Math.min(width, height);
  return {
    width,
    height,
    // The horizon stands at its foot. Measured so that the first shelf shows whole under it and the
    // second one's heading does not show at all.
    heroH: Math.round(height * 0.715),
    bend: Math.round(width * 0.026),
    safeBottom: Math.max(20, Math.round(short * 0.05)),
  };
};

export default {
  colors, track, radius, fontSize, spacing, nav, focus, motion, card, cardAura, CLEARANCE, CANCEL,
};
