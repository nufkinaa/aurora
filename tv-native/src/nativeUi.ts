// The small native module beside the native views (android/.../ui/AuroraUiPackage.kt). Without it (the
// logic tests) the build is 0 and a decor stays the JSON it was.
import {NativeModules, processColor} from 'react-native';
import theme from './theme';

const native = NativeModules.AuroraUi as
  | {getConstants: () => {versionCode: number}; setCardDecor: (json: string) => string; setTheme: (json: string) => boolean}
  | undefined;

/** The APK's versionCode, for reports and the perf events. */
export const versionCode: number = native?.getConstants().versionCode ?? 0;

/** Hands Card.tsx's styles to the native card once; what a card then carries as `decor`. */
export const registerCardDecor = (json: string): string => native?.setCardDecor(json) ?? json;

// The theme, for the views drawn in Kotlin (UiTheme.kt reads these keys).
if (native) {
  const {motion, focus, nav, card, radius} = theme;
  native.setTheme(
    JSON.stringify({
      ease: motion.ease,
      ringMs: focus.duration,
      focusTension: focus.spring.tension,
      focusFriction: focus.spring.friction,
      slideBounciness: motion.slide.bounciness,
      slideSpeed: motion.slide.speed,
      slideMs: motion.med,
      heroFadeMs: motion.heroFade,
      railOpen: nav.railOpen,
      railFeather: nav.feather,
      railBody: processColor(nav.body),
      railScrim: processColor(nav.scrim),
      railHueA: processColor(nav.hues[0]),
      railHueB: processColor(nav.hues[1]),
      cardRadius: radius.m,
      cardBrighten: processColor(card.brighten),
      cardTileFrom: processColor(card.tile[0]),
      cardTileTo: processColor(card.tile[1]),
    }),
  );
}
