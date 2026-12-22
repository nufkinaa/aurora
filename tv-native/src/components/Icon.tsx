// The app's icons, 24 x 24. The filled ones are the player's and the cards'; the drawn ones (one
// line, round ends) are the rail's and the website bar's (public/index.html).
import React from 'react';
import Svg, {Path, Rect, Text as SvgText, G} from 'react-native-svg';
import theme from '../theme';

const {colors} = theme;

export type IconName =
  | 'play'
  | 'pause'
  | 'back'
  | 'plus'
  | 'check'
  | 'cc'
  | 'forward10'
  | 'back10'
  | 'fullscreen'
  | 'speed'
  | 'download'
  | 'search'
  | 'mic'
  | 'close'
  | 'info'
  | 'gear'
  | 'volume'
  | 'volumeOff'
  | 'film'
  | 'series'
  | 'people'
  | 'xray'
  | 'skip'
  | 'sparkle'
  | 'chat'
  | 'calendar'
  | 'clock'
  | 'refresh'
  | 'warning'
  | 'send'
  | 'home'
  | 'find'
  | 'reel'
  | 'tv'
  | 'list'
  | 'day'
  | 'sliders'
  | 'more'
  | 'star'
  | 'arrow'
  | 'heart'
  | 'thumbDown';

type Props = {name: IconName; size?: number; color?: string};

export default function Icon({name, size = 24, color = colors.white}: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
      {glyph(name, color)}
    </Svg>
  );
}

const line = (d: string, color: string, extra?: React.ReactNode) => (
  <G fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
    <Path d={d} />
    {extra}
  </G>
);

function glyph(name: IconName, color: string) {
  switch (name) {
    case 'home':
      return line('M10.7 3.6a2 2 0 0 1 2.6 0l6.5 5.6a2 2 0 0 1 .7 1.5V18a2.3 2.3 0 0 1-2.3 2.3H5.8A2.3 2.3 0 0 1 3.5 18v-7.3a2 2 0 0 1 .7-1.5z', color);
    case 'find':
      return line('M17.5 11a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zM16 16l4.5 4.5', color);
    case 'reel':
      return line('M5.5 4h13A2.5 2.5 0 0 1 21 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-11A2.5 2.5 0 0 1 5.5 4zM8 4v16M16 4v16M3 12h18', color);
    case 'tv':
      return line('M5.5 7.5h13A2.5 2.5 0 0 1 21 10v7.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5V10a2.5 2.5 0 0 1 2.5-2.5zM8 3.5l4 4 4-4', color);
    case 'list':
      return line('M6.5 4h11a1 1 0 0 1 1 1v15.2L12 15.6l-6.5 4.6V5a1 1 0 0 1 1-1z', color);
    case 'day':
      return line('M5.5 5h13A2.5 2.5 0 0 1 21 7.5v10a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-10A2.5 2.5 0 0 1 5.5 5zM3 10h18M8 3v4M16 3v4', color);
    case 'sliders':
      return line('M4 7.5h9M19 7.5h1M4 16.5h1M11 16.5h9', color, <Path d="M18.4 7.5a2.4 2.4 0 1 1-4.8 0 2.4 2.4 0 0 1 4.8 0zM10.4 16.5a2.4 2.4 0 1 1-4.8 0 2.4 2.4 0 0 1 4.8 0z" />);
    case 'more':
      return <Path d="M6.9 12a1.9 1.9 0 1 1-3.8 0 1.9 1.9 0 0 1 3.8 0zM13.9 12a1.9 1.9 0 1 1-3.8 0 1.9 1.9 0 0 1 3.8 0zM20.9 12a1.9 1.9 0 1 1-3.8 0 1.9 1.9 0 0 1 3.8 0z" />;
    case 'star':
      return <Path d="M12 2.6l2.8 6 6.5.8-4.8 4.5 1.3 6.5L12 17.2l-5.8 3.2 1.3-6.5L2.7 9.4l6.5-.8z" />;
    case 'arrow':
      return line('M9 5l7 7-7 7', color);
    case 'heart':
      return line('M12 20S3.5 15 3.5 9.2A4.7 4.7 0 0 1 12 6.5a4.7 4.7 0 0 1 8.5 2.7C20.5 15 12 20 12 20z', color);
    case 'thumbDown':
      return (
        <G transform="rotate(180 12 12)" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
          <Path d="M7.5 10.5 11 3.8c1.6 0 2.7 1.2 2.4 2.8l-.6 3.1h5.1a2 2 0 0 1 2 2.4l-1.2 6a2.2 2.2 0 0 1-2.2 1.8h-9zM7.5 10.5H4v9.4h3.5" />
        </G>
      );
    case 'play':
      return (
        <Path d="M8 5.14v13.72c0 .8.87 1.3 1.56.88l10.98-6.86a1.03 1.03 0 0 0 0-1.76L9.56 4.26A1.03 1.03 0 0 0 8 5.14z" />
      );
    case 'send':
      // [household] a paper plane: Recommend (the site's icon)
      return <Path d="M3.4 20.4 21 12 3.4 3.6 3.4 10.2 15 12 3.4 13.8z" />;
    case 'xray':
      // an eye: who is in this scene
      return (
        <Path
          fillRule="evenodd"
          d="M12 5C6.6 5 2.9 9.1 1.5 12c1.4 2.9 5.1 7 10.5 7s9.1-4.1 10.5-7C21.1 9.1 17.4 5 12 5zm0 11.2a4.2 4.2 0 1 1 0-8.4 4.2 4.2 0 0 1 0 8.4zm0-6.4a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4z"
        />
      );
    case 'pause':
      return (
        <>
          <Rect x="6" y="4" width="4.4" height="16" rx="1.4" />
          <Rect x="13.6" y="4" width="4.4" height="16" rx="1.4" />
        </>
      );
    case 'back':
      return <Path d="M15.5 4.5 8 12l7.5 7.5-1.8 1.8L4.4 12l9.3-9.3z" />;
    // Film vs series, for the card kind tags — the site's own paths (ui.js).
    // Both have to survive at 11px on top of artwork, so they are told apart by
    // SILHOUETTE rather than detail: a notched strip against a screen on a stand.
    case 'film':
      return <Path d="M18 4l2 4h-3l-2-4h-2l2 4h-3l-2-4H8l2 4H7L5 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V4h-4z" />;
    case 'series':
      return (
        <>
          <Rect x="2" y="4" width="20" height="13" rx="2" />
          <Rect x="8" y="19" width="8" height="2" rx="1" />
        </>
      );
    // Two heads — the watch-party button (the site uses the 👥 glyph).
    case 'people':
      return (
        <Path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zm7 1a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM9 13c-3.3 0-7 1.7-7 4.2V20h14v-2.8C16 14.7 12.3 13 9 13zm7 1.2c-.6 0-1.2.1-1.8.2 1.1.9 1.8 2 1.8 3.4V20h6v-2.6c0-2-3.3-3.2-6-3.2z" />
      );
    // Skip to the end of a range — the Skip intro button.
    case 'skip':
      return <Path d="M5 5.5v13l9-6.5-9-6.5zM16 5h2.5v14H16z" />;
    // The AI page's set (2026-10-08). Same weight and 24x24 box as the rest,
    // filled silhouettes so they hold at 14-18dp on a TV.
    // Two four-point stars and a fleck: the AI mark (the kicker, Find, picks).
    case 'sparkle':
      return (
        <Path d="M10 2.5l1.9 5.6 5.6 1.9-5.6 1.9L10 17.5l-1.9-5.6L2.5 10l5.6-1.9zM18 13.5l.95 2.05L21 16.5l-2.05.95L18 19.5l-.95-2.05L15 16.5l2.05-.95zM18 2.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z" />
      );
    // A speech bubble with lines — "say it in your own words" (the mood field).
    case 'chat':
      return (
        <Path d="M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zM6 9h12v2H6V9zm8 5H6v-2h8v2zm4-6H6V6h12v2z" />
      );
    // A page of a calendar — the Era group.
    case 'calendar':
      return (
        <Path d="M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 16H5V9h14v11zM7 11h5v5H7z" />
      );
    // A clock face — the Length group.
    case 'clock':
      return (
        <Path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm.5-13H11v6l5.2 3.2.8-1.3-4.5-2.7V7z" />
      );
    // A circular arrow — ask again.
    case 'refresh':
      return (
        <Path d="M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z" />
      );
    // A triangle with a bang — notices and errors.
    case 'warning':
      return <Path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" />;
    case 'plus':
      return <Path d="M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z" />;
    case 'check':
      return <Path d="M9.6 16.4 5.2 12l-1.7 1.7 6.1 6.1L20.5 9l-1.7-1.7z" />;
    case 'cc':
      return (
        <Path d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 14H4V6h16v12zM6 10h2v2H6v-2zm0 4h8v2H6v-2zm10 0h2v2h-2v-2zm-6-4h8v2h-8v-2z" />
      );
    // The site draws the "10" as an SVG <text> inside the arrow. Keeping it as
    // text (rather than baking it into the path) is what makes the two skip
    // icons legible at a distance.
    case 'forward10':
      return (
        <>
          <Path d="M12 3V1.8L16.2 5 12 8.2V6c-3.3 0-6 2.7-6 6s2.7 6 6 6 6-2.7 6-6h2c0 4.4-3.6 8-8 8s-8-3.6-8-8 3.6-8 8-8z" />
          <SvgText x="8.2" y="15.5" fontSize="7.5" fontWeight="800" fill={color}>
            10
          </SvgText>
        </>
      );
    case 'back10':
      return (
        <>
          <Path d="M12 3V1.8L7.8 5 12 8.2V6c3.3 0 6 2.7 6 6s-2.7 6-6 6-6-2.7-6-6H4c0 4.4 3.6 8 8 8s8-3.6 8-8-3.6-8-8-8z" />
          <SvgText x="8.2" y="15.5" fontSize="7.5" fontWeight="800" fill={color}>
            10
          </SvgText>
        </>
      );
    case 'fullscreen':
      return <Path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z" />;
    case 'speed':
      return (
        <Path d="M20.4 8.6a10 10 0 1 0 1.1 4.6h-2a8 8 0 1 1-.9-3.7l-3.4 3.4a2.5 2.5 0 1 0 1.4 1.4l5.6-5.6-1.8-.1z" />
      );
    case 'download':
      return <Path d="M12 3v10.6l-3.8-3.8-1.4 1.4L12 17.4l5.2-6.2-1.4-1.4-2.8 3.8V3h-2zM5 19h14v2H5z" />;
    case 'search':
      return (
        <Path d="M15.5 14h-.8l-.3-.3a6.5 6.5 0 1 0-.7.7l.3.3v.8l5 5 1.5-1.5-5-5zm-6 0a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9z" />
      );
    // voice search (the website's mic in voice.js is the same path)
    case 'mic':
      return <Path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z" />;
    case 'close':
      return <Path d="M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z" />;
    case 'info':
      return <Path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z" />;
    case 'gear':
      // The site nudges this one left by 1 to optically centre it.
      return (
        <G translateX={-1}>
          <Path d="M19.4 13a7.6 7.6 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-1.7-1L15 3.5h-4l-.3 2.5a7.5 7.5 0 0 0-1.7 1l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 1.7 1l.3 2.5h4l.3-2.5a7.5 7.5 0 0 0 1.7-1l2.4 1 2-3.4-2-1.6zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" />
        </G>
      );
    case 'volume':
      return (
        <Path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z" />
      );
    case 'volumeOff':
      return (
        <G scale={0.92}>
          <Path d="M3 9v6h4l5 5V4L7 9H3zm18.5 3-2.2-2.2-1.4 1.4 2.2 2.2-2.2 2.2 1.4 1.4 2.2-2.2 2.2 2.2 1.4-1.4-2.2-2.2 2.2-2.2-1.4-1.4-2.2 2.2z" />
        </G>
      );
  }
}
