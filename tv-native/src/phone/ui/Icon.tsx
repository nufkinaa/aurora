// Every icon of the phone app, the website's drawings (public/js/icons.js): 24 by 24, a 1.9 line with
// round ends, filled only where it is a shape by nature. `on`: you are here, the shape is filled.
import React from 'react';
import {I18nManager, View} from 'react-native';
import Svg, {Circle, G, Path, Rect, Text as SvgText} from 'react-native-svg';
import {FAMILY} from '../../typeface';

const TEN = 'ten';
type Part = string | [number, number, number] | [number, number, number, number, number] | typeof TEN;
// a path, a circle [x, y, r], a rounded box [x, y, w, h, r]
const LINES = {
  back10: ['M4.5 12a7.5 7.5 0 1 0 2.6-5.7L4.5 8.5M4.5 4v4.5H9', TEN],
  forward10: ['M19.5 12a7.5 7.5 0 1 1-2.6-5.7l2.6 2.2M19.5 4v4.5H15', TEN],
  replay: ['M4.5 12a7.5 7.5 0 1 0 2.6-5.7L4.5 8.5M4.5 4v4.5H9'],
  cc: [[3, 5, 18, 14, 3], 'M7 11h3M13 11h4M7 15h6M16 15h1'],
  speed: ['M5.6 18.4a9 9 0 1 1 12.8 0M12 13l4-4', [12, 13, 1.2]],
  volume: ['M4 9.5v5h3.2L12 18.5v-13L7.2 9.5zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11'],
  volumeOff: ['M4 9.5v5h3.2L12 18.5v-13L7.2 9.5zM16 9.5l5 5M21 9.5l-5 5'],
  fullscreen: ['M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3'],
  fullscreenOff: ['M9 4v3a2 2 0 0 1-2 2H4M20 9h-3a2 2 0 0 1-2-2V4M15 20v-3a2 2 0 0 1 2-2h3M4 15h3a2 2 0 0 1 2 2v3'],
  pip: [[3, 5, 18, 14, 3], [12, 11.5, 6, 4.5, 1]],
  cast: [[3, 5, 18, 14, 3], 'M7 15.5h.01M7 12.2a3.3 3.3 0 0 1 3.3 3.3M7 9a6.5 6.5 0 0 1 6.5 6.5'],
  xray: ['M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2', [12, 9.8, 2.2], 'M8 16.5c.6-2 2-3 4-3s3.4 1 4 3'],
  episodes: ['M4 7h16M4 12h16M4 17h10'],
  gear: [
    [12, 12, 3],
    'M10.3 5.75a1.8 1.8 0 0 1 3.4 0l.4 1.2 1.3.7 1.2-.3a1.8 1.8 0 0 1 1.7 3l-.8.9v1.5l.8.9a1.8 1.8 0 0 1-1.7 3l-1.2-.3-1.3.7-.4 1.2a1.8 1.8 0 0 1-3.4 0l-.4-1.2-1.3-.7-1.2.3a1.8 1.8 0 0 1-1.7-3l.8-.9v-1.5l-.8-.9a1.8 1.8 0 0 1 1.7-3l1.2.3 1.3-.7z',
  ],
  brightness: [[12, 12, 3.8], 'M12 3v1.8M12 19.2V21M3 12h1.8M19.2 12H21M5.6 5.6l1.3 1.3M17.1 17.1l1.3 1.3M18.4 5.6l-1.3 1.3M6.9 17.1l-1.3 1.3'],
  aspect: [[3, 5, 18, 14, 3], 'M7 12V9.5h3M17 12v2.5h-3'],
  rotate: ['M4.5 12a7.5 7.5 0 0 1 12.8-5.3l2.2 2.1M19.5 4.3v4.5H15M19.5 12a7.5 7.5 0 0 1-12.8 5.3l-2.2-2.1M4.5 19.7v-4.5H9'],
  // places
  home: ['M10.7 3.6a2 2 0 0 1 2.6 0l6.5 5.6a2 2 0 0 1 .7 1.5V18a2.3 2.3 0 0 1-2.3 2.3H5.8A2.3 2.3 0 0 1 3.5 18v-7.3a2 2 0 0 1 .7-1.5z'],
  search: [[11, 11, 6.5], 'm16 16 4.5 4.5'],
  list: ['M6.5 4h11a1 1 0 0 1 1 1v15.2L12 15.6l-6.5 4.6V5a1 1 0 0 1 1-1z'],
  download: ['M12 4v10.5m0 0 4.2-4.2M12 14.5l-4.2-4.2M5 19.5h14'],
  downloadDevice: [[6.5, 2.8, 11, 18.4, 2.6], 'M12 7v6.5m0 0 2.5-2.5M12 13.5 9.5 11M10.5 17.8h3'],
  film: [[3.5, 5, 17, 14, 2.5], 'M8 5v14M16 5v14M3.5 12h17'],
  series: [[3, 7, 18, 12.5, 2.5], 'm8 3 4 4 4-4'],
  calendar: [[4, 5.5, 16, 14.5, 3], 'M4 10h16M8.5 3.5v4M15.5 3.5v4'],
  person: [[12, 8, 4], 'M4.5 20.5c.8-4 3.6-6 7.5-6s6.7 2 7.5 6'],
  people: [[9, 8.5, 3.5], 'M2.8 19.5c.7-3.5 3-5.2 6.2-5.2s5.5 1.7 6.2 5.2M15.5 5.3a3.5 3.5 0 0 1 0 6.4M17.8 14.8c1.8.7 2.9 2.2 3.4 4.7'],
  tv: [[3, 4.5, 18, 12.5, 2.5], 'M8.5 20.5h7'],
  phone: [[6.5, 2.8, 11, 18.4, 2.6], 'M10.5 17.8h3'],
  switch: ['M4 8.5h14l-3.5-3.5M20 15.5H6l3.5 3.5'],
  out: ['M10 4H7a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h3M15 8l4 4-4 4M19 12H9.5'],
  new: ['M12 3.5l2.1 5.9 5.9 2.1-5.9 2.1L12 19.5l-2.1-5.9L4 11.5l5.9-2.1z'],
  child: [[12, 12, 8.5], 'M9 10h.01M15 10h.01M8.5 14c1 1.5 2.1 2.2 3.5 2.2s2.5-.7 3.5-2.2'],
  storage: [[4, 4.5, 16, 6.5, 2], [4, 13, 16, 6.5, 2], 'M8 7.8h.01M8 16.3h.01'],
  // doing
  plus: ['M12 5v14M5 12h14'],
  minus: ['M5 12h14'],
  check: ['m5 12.5 4.6 4.6L19 7.5'],
  close: ['M6 6l12 12M18 6 6 18'],
  back: ['M19 12H5.5M11 5.5 4.5 12l6.5 6.5'],
  chevronLeft: ['m14.5 5.5-6.5 6.5 6.5 6.5'],
  chevronRight: ['m9.5 5.5 6.5 6.5-6.5 6.5'],
  chevronDown: ['m5.5 9.5 6.5 6.5 6.5-6.5'],
  recommend: ['M20.5 3.5 10.3 13.7M20.5 3.5l-6.3 17-3.9-6.8-6.8-3.9z'],
  share: ['M12 15V4m0 0L8 8m4-4 4 4M6 11.5H5.5A1.5 1.5 0 0 0 4 13v5.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V13a1.5 1.5 0 0 0-1.5-1.5H18'],
  clapper: ['M4 10.5h16v7.3a2.2 2.2 0 0 1-2.2 2.2H6.2A2.2 2.2 0 0 1 4 17.8zM4 10.5 3.2 7.2 18.7 3.4l.8 3.3zM8.2 5.9l2.2 3.2M13 4.7l2.2 3.2'],
  info: [[12, 12, 8.5], 'M12 11v5M12 7.8h.01'],
  report: ['M5.5 21V4.5M5.5 5c4-2.5 8 2.5 13 0v9.5c-5 2.5-9-2.5-13 0'],
  sort: ['M4 7h16M7 12h10M10 17h4'],
  trash: ['M4.5 6.5h15M9.5 6.5V5A1.5 1.5 0 0 1 11 3.5h2A1.5 1.5 0 0 1 14.5 5v1.5M6.5 6.5l.8 12a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9l.8-12M10.2 10.5v6M13.8 10.5v6'],
  versions: [[8, 8, 12, 12, 2.5], 'M16 4.5H7A2.5 2.5 0 0 0 4.5 7v9'],
  eye: ['M2.8 12S6 5.8 12 5.8 21.2 12 21.2 12 18 18.2 12 18.2 2.8 12 2.8 12z', [12, 12, 2.8]],
  eyeOff: ['M4 4l16 16M9.6 6.1A9.4 9.4 0 0 1 12 5.8c6 0 9.2 6.2 9.2 6.2a16 16 0 0 1-2.6 3.3M6.3 7.9A15.6 15.6 0 0 0 2.8 12S6 18.2 12 18.2a9.3 9.3 0 0 0 4-.9M10 10.1a2.8 2.8 0 0 0 3.9 3.9'],
  heart: ['M12 20S3.5 15 3.5 9.2A4.7 4.7 0 0 1 12 6.5a4.7 4.7 0 0 1 8.5 2.7C20.5 15 12 20 12 20z'],
  thumb: ['M7.5 10.5 11 3.8c1.6 0 2.7 1.2 2.4 2.8l-.6 3.1h5.1a2 2 0 0 1 2 2.4l-1.2 6a2.2 2.2 0 0 1-2.2 1.8h-9zM7.5 10.5H4v9.4h3.5'],
  thumbDown: ['M16.5 13.5 13 20.2c-1.6 0-2.7-1.2-2.4-2.8l.6-3.1H6.1a2 2 0 0 1-2-2.4l1.2-6a2.2 2.2 0 0 1 2.2-1.8h9zM16.5 13.5H20V4.1h-3.5'],
  bell: ['M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5h4'],
  lock: [[5, 10.5, 14, 10, 2.8], 'M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5'],
  lockOpen: [[5, 10.5, 14, 10, 2.8], 'M8.5 10.5V7.6a3.5 3.5 0 0 1 6.7-1.4'],
  mic: [[9, 3.2, 6, 11, 3], 'M5.8 11.5a6.2 6.2 0 0 0 12.4 0M12 17.7v3'],
  edit: ['M4.5 19.5 5.4 15.6 15.9 5.1a2 2 0 0 1 2.8 0l.2.2a2 2 0 0 1 0 2.8L8.4 18.6zM14.2 6.8l3 3'],
  warn: ['M12 4 2.8 19.5h18.4zM12 10v4.5M12 17h.01'],
  help: [[12, 12, 8.5], 'M9.5 9.5a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.2 1-1.2 1.8M12 16.5h.01'],
  clock: [[12, 12, 8.2], 'M12 7.4V12l3 1.8'],
  link: ['M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
} as const satisfies Record<string, readonly Part[]>;

const SOLID = {
  play: ['M7 5.3c0-1.3 1.4-2.1 2.5-1.4l10.1 6.5a1.9 1.9 0 0 1 0 3.2L9.5 20.1C8.4 20.8 7 20 7 18.7z'],
  pause: [[6, 4.5, 4.3, 15, 1.5], [13.7, 4.5, 4.3, 15, 1.5]],
  next: ['M5 6.2c0-1 1.1-1.5 1.9-1l8.4 5.9a1.1 1.1 0 0 1 0 1.8l-8.4 5.9c-.8.5-1.9 0-1.9-1z', [17, 5, 2.6, 14, 1.3]],
  more: [[5, 12, 1.9], [12, 12, 1.9], [19, 12, 1.9]],
  star: ['M12 2.8l2.8 5.9 6.4.9-4.7 4.5 1.2 6.4L12 17.4l-5.7 3.1 1.2-6.4L2.8 9.6l6.4-.9z'],
} as const satisfies Record<string, readonly Part[]>;

export type IconName = keyof typeof LINES | keyof typeof SOLID;

// pointing left is "back" only where one reads from the left
const MIRRORED = new Set<string>(['back', 'chevronLeft', 'chevronRight', 'recommend', 'out']);

const draw = (p: Part, i: number, color: string) => {
  if (p === TEN)
    return (
      <SvgText key={i} x={12} y={15.4} textAnchor="middle" fontSize={7.6} fontWeight="700" fontFamily={FAMILY} fill={color} stroke="none">
        10
      </SvgText>
    );
  if (typeof p === 'string') return <Path key={i} d={p} />;
  return p.length === 3 ? <Circle key={i} cx={p[0]} cy={p[1]} r={p[2]} /> : <Rect key={i} x={p[0]} y={p[1]} width={p[2]} height={p[3]} rx={p[4]} />;
};

function Icon({name, size = 24, color = '#fff', on}: {name: IconName; size?: number; color?: string; on?: boolean}) {
  const line = (LINES as Record<string, readonly Part[]>)[name];
  const parts = line || (SOLID as Record<string, readonly Part[]>)[name];
  const drawn = (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <G fill={!line || on ? color : 'none'} stroke={line ? color : 'none'} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
        {parts.map((p, i) => draw(p, i, color))}
      </G>
    </Svg>
  );
  return I18nManager.isRTL && MIRRORED.has(name) ? <View style={FLIP}>{drawn}</View> : drawn;
}

export default React.memo(Icon);

const FLIP = {transform: [{scaleX: -1}]};
