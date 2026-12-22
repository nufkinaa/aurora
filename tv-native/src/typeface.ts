// The apps' letters are the website's. Every style that sets a size of text gets the family here, once, so
// no screen names it. MUST be imported before any screen. (Hebrew and what else it lacks: Android's own.)
import {StyleSheet} from 'react-native';

export const FAMILY = 'Aurora'; // registered in MainApplication.kt

type Styles = Record<string, Record<string, unknown>>;
const create = StyleSheet.create as unknown as (styles: Styles) => Styles;
(StyleSheet as unknown as {create: typeof create}).create = styles => {
  for (const style of Object.values(styles)) {
    if (style && style.fontSize != null && style.fontFamily == null) style.fontFamily = FAMILY;
  }
  return create(styles);
};
