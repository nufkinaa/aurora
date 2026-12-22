// The TV app's one theme: every colour, size, type step, curve and time. The views drawn in Kotlin
// read it too (nativeUi.ts hands it over).
import { Easing, useWindowDimensions } from "react-native";
import { useCanvas } from "./canvas";
export const colors = {
  bg: "#0b0c14",
  bgRaised: "#131523",
  // see-through on purpose: these sit over artwork more often than over the page
  surface: "rgba(255,255,255,0.06)",
  surfaceHover: "rgba(255,255,255,0.11)",
  line: "rgba(255,255,255,0.09)",
  glass: "rgba(13,14,24,0.72)",
  text: "#f3f4f8",
  textDim: "#9aa1b5",
  textFaint: "#616880",
  accent: "#8b7bff",
  accentStrong: "#6c58ff",
  progress: "#8b7bff",
  // White, on everything but Play and Stream (violet): see Focusable.
  focusRing: "rgba(255,255,255,0.95)",
  star: "#f5c542",
  // Film vs series, on home's mixed rows. One warm and one cool, because warm
  // against cool is the difference the eye catches before it reads either word.
  kindFilm: "#f0c67e",
  kindSeries: "#7fd1e8",
  black: "#000000",
  white: "#ffffff",
};

export const radius = { s: 8, m: 12, l: 18, pill: 999 };

// Nothing smaller: the faint text colour is below AA contrast at any size, so what is less important is
// told by colour, not size.
export const fontSize = {
  hero: 30,
  title: 24,
  row: 18,
  body: 15,
  small: 13,
};

// pageX and pageY are the TV's safe inset, 5 % of a 960 x 540 dp panel: some sets crop the edges.
// contentLeft is the closed rail plus 12.
export const spacing = {
  xs: 4, sm: 8, md: 14, lg: 20, xl: 32,
  pageX: 48, pageY: 27, contentLeft: 84,
};

// The left rail: closed, and open over the page. `feather` is how far its right edge bleeds into the page.
export const nav = {
  rail: 72,
  railOpen: 240,
  feather: 48,
  body: "#0a0b14",
  scrim: "#080910",
  // the two lights that drift in the open panel
  hues: ["#6856e2", "#46c896"],
};

// The site's curve (--ease) and its two times, plus the slides of shelves and of Home's column.
export const motion = {
  ease: [0.2, 0.7, 0.2, 1] as const,
  fast: 160,
  med: 280,
  heroFade: 260,
  slide: { bounciness: 0, speed: 12 },
};
export const EASE = Easing.bezier(...motion.ease);

// The focused element: a ring that fades in, and a scale on a spring with a small overshoot. Quick enough
// for a held arrow (some 20 moves a second).
export const focus = {
  borderWidth: 3,
  // a card's; an element that differs passes its own `scaleTo` (a full-width row 1.01)
  scale: 1.055,
  duration: motion.fast,
  spring: { tension: 180, friction: 14, restDisplacementThreshold: 0.001 },
};

// What a focused card wears: a thinner, softer ring than the rest, a deep shadow, a small rise.
export const cardAura = {
  edge: {width: 2, color: 'rgba(255,255,255,0.9)'},
  shadow: '0 18px 36px rgba(0,0,0,0.6)',
  lift: 3,
};

// A picture card's own touches, drawn natively.
export const card = {
  // white over a focused picture
  brighten: "rgba(255,255,255,0.055)",
  // the ground of a card without a picture, top to bottom
  tile: ["#1b1d31", "#101120"],
};

// What a clipping container must leave around a focused card (its scale, rise and shadow). Too much costs
// some height; too little cuts the ring. Nothing sideways: a clipped dark shadow does not show.
export const CLEARANCE = {above: 28, below: 61};

// The margins that give the clearance back. A plain View can carry them; a recycled list cell cannot, so a
// vertical list spends the clearance as contentContainer padding and is that much taller.
export const CANCEL = {top: -23, bottom: -53};

// Panels do not agree on a dp size (960 x 540 on most, 1280 x 720 or 1920 x 1080 on some): the big blocks are
// shares of the window, never constants.
export const useTvMetrics = () => {
  // The logical canvas (canvas.tsx) when the app is drawn scaled; the window
  // itself on a 960-wide panel.
  const win = useWindowDimensions();
  const canvas = useCanvas();
  const width = canvas ? canvas.width : win.width;
  const height = canvas ? canvas.height : win.height;
  const short = Math.min(width, height);
  return {
    width,
    height,
    // the shelves show under the billboard without a scroll
    heroH: Math.round(height * 0.66),
    heroPadBottom: 18,
    heroTitle: Math.round(width * 0.03),
    safeBottom: Math.max(20, Math.round(short * 0.05)),
    detailBackdrop: Math.round(height * 0.6),
  };
};

export default {
  colors, radius, fontSize, spacing, nav, focus, motion, card, cardAura, CLEARANCE, CANCEL,
};
