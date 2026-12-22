// The old look's names in the new theme's values, for the screens that have not been rebuilt yet. A screen
// that is rebuilt takes ../theme and ../ui; when the last one has, this folder goes.
import {colors as tv} from '../../theme';
import {colors as now, edge, radius as r, ramp, size, space} from '../theme';

export const colors = {
  ...tv,
  ...now,
  glass: now.panel,
  glassEdge: now.line,
  kicker: now.fill,
  kickerFilm: now.star,
  kickerSeries: now.accent,
  owned: now.good,
  danger: now.bad,
  chip: now.fill,
  chipOn: now.fillStrong,
};
export const GUTTER = space.page;
export const radius = {s: r.mark, m: r.small, l: r.picture, xl: r.button, hero: r.panel, pill: r.button};

const lines = {borderWidth: 1, borderColor: now.line} as const;
const still = 'linear-gradient(rgba(0,0,0,0), rgba(0,0,0,0))';
export const RG_LINES = lines;
export const RG_ROW = lines;
export const RG_PANE = lines;
export const RG_FIELD = lines;
export const RG_RINGED = lines;
export const RG_RINGED_S = lines;
export const G_EDGE = lines;
export const E_EDGE_THICK = lines;
export const RG_FIELD_ON = (c: string) => ({borderColor: c}) as const;
export const edgeAll = (c: string) => ({borderColor: c}) as const;
export const RG_BODY = still;
export const G_FILL = still;
export const RG_EDGE = {...edge, experimental_backgroundImage: still};
export const RG_EDGE_SMALL = RG_EDGE;
export const RG_HAIR = now.line;
export const RG_FOOT = now.line;
export const RG_DAY_HAS = `inset 0 0 0 1px ${now.line}`;
export const E = {chrome: now.glass, bar: now.bar, thick: 'rgba(4,4,10,0.94)'} as const;
export const E_WELL = {backgroundColor: now.fillStrong, borderWidth: 1, borderColor: now.line} as const;
export const E_WORDS = {};
export const CTL = {page: now.fill, on: now.fill, in: now.fillStrong} as const;
export const CTL_ON = {backgroundColor: now.fillStrong, borderColor: 'rgba(226,222,255,0.32)'} as const;
export const SLAB = 'rgba(226,222,255,0.04)';
export const BTN = {
  L: {h: size.button, pad: 24, font: 16.3, icon: 20},
  M: {h: size.buttonSmall, pad: 17, font: 15.2, icon: 18},
  S: {h: 38, pad: 14, font: 14.4, icon: 16},
  weight: '600',
} as const;
export {DISABLED} from '../theme';
export const TAB_WORD = {rest: now.textFaint, on: now.text, markH: 3, glow: 'none', rail: now.line} as const;
export const EP_W = 264;
export const SHELF_GAP = space.gap;
export {ramp};
