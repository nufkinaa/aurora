// The small native module beside the native views (android/.../ui/AuroraUiPackage.kt). Without it (the
// logic tests) the build is 0.
import {NativeModules, processColor} from 'react-native';
import theme from './theme';

const native = NativeModules.AuroraUi as
  | {getConstants: () => {versionCode: number}; setTheme: (json: string) => boolean}
  | undefined;

/** The APK's versionCode, for reports and the perf events. */
export const versionCode: number = native?.getConstants().versionCode ?? 0;

// The theme, for the views drawn in Kotlin (UiTheme.kt reads these keys).
if (native) {
  const {colors, motion, focus, nav, card, radius, track} = theme;
  native.setTheme(
    JSON.stringify({
      ease: motion.ease,
      ringMs: focus.duration,
      focusTension: focus.spring.tension,
      focusFriction: focus.spring.friction,
      focusScale: focus.scale,
      ringWidth: focus.borderWidth,
      ringColor: processColor(colors.focusRing),
      page: processColor(colors.bg),
      slideBounciness: motion.slide.bounciness,
      slideSpeed: motion.slide.speed,
      slideMs: motion.med,
      horizonMs: motion.horizon,
      track: track.colors.map(c => processColor(c)),
      trackStops: track.stops,
      railOpen: nav.railOpen,
      railFeather: nav.feather,
      railBody: processColor(nav.body),
      railScrim: processColor(nav.scrim),
      railHueA: processColor(nav.hues[0]),
      railHueB: processColor(nav.hues[1]),
      cardRadius: radius.m,
      cardRim: processColor(colors.rim),
      ink: processColor(colors.text),
      inkDim: processColor(colors.textDim),
      accent: processColor(colors.accent),
      cardTileFrom: processColor(card.tile[0]),
      cardTileTo: processColor(card.tile[1]),
    }),
  );
}
