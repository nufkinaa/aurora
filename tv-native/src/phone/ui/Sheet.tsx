// A bottom sheet (Material's, in Aurora's dark glass): slides up over a dimmed
// page, a handle on top, Back or a tap outside closes it. Its content scrolls
// when it is taller than ~80% of the screen — down to the screen's edge, the
// gesture strip's room inside the scroll (a band 36 dp tall stood empty under
// the list before: ui-phone 2026-11-10). With the keyboard up the sheet rides on
// top of it (Android 15+ draws edge to edge, so the window no longer shrinks for
// the keyboard and a field in a sheet ended up under it).
// ONE layout for every sheet (2026-12-11), the website's phone dialog (ui.js
// openDialog, components.css "Dialogs and sheets: one layout"): the grabber
// (36 x 4); the head - the title (20/700), one line under it, a 40 dp close X
// at its right; the body, the ONLY part that scrolls; then the foot, which
// stays in view - the buttons STACKED full width at 48 with the main one on
// top (SheetButtons, below), clear of the gesture strip. Top corners 28. What
// a sheet holds stands on a pane, so its controls take the pane's tint
// (ui/Surface.tsx).
import React, {useEffect, useRef, useState} from 'react';
import {Animated, Easing, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {colors, GUTTER, RG_BODY, RG_SHEET} from '../theme';
import GlassRim from './GlassRim';
import Icon from './Icon';
import Tap from './Tap';
import {OnPane} from './Surface';

export default function Sheet({
  visible,
  onClose,
  title,
  sub,
  children,
  scroll = true,
  footer,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  sub?: string;
  children?: React.ReactNode;
  scroll?: boolean;
  /** what stays in view under the scrolling body: the sheet's buttons (SheetButtons), a total line */
  footer?: React.ReactNode;
}) {
  const y = useRef(new Animated.Value(1)).current;
  const insets = useSafeAreaInsets();
  const {height, width} = useWindowDimensions();
  // the keyboard's height (dp, above the navigation bar), 0 while it is down
  const [kb, setKb] = useState(0);
  useEffect(() => {
    if (!visible) return;
    const show = Keyboard.addListener('keyboardDidShow', e => setKb(Math.max(0, e.endCoordinates?.height || 0)));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKb(0));
    return () => {
      show.remove();
      hide.remove();
      setKb(0);
    };
  }, [visible]);
  useEffect(() => {
    if (visible) {
      y.setValue(1);
      Animated.timing(y, {toValue: 0, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true}).start();
    }
  }, [visible, y]);
  const maxW = Math.min(width, 640);
  const Body = scroll ? ScrollView : View;
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <Animated.View
        style={[
          s.sheet,
          {
            width: maxW,
            alignSelf: 'center',
            // (the keyboard's room is the padding below, inside this height)
            maxHeight: kb ? height - insets.top - 8 : height * 0.86,
            paddingBottom: kb ? kb + insets.bottom + 8 : scroll || footer ? 0 : insets.bottom + 12,
            transform: [{translateY: y.interpolate({inputRange: [0, 1], outputRange: [0, 400]})}],
          },
        ]}>
        <GlassRim r={TOP_R} edge={1} footless />
        <View style={s.handle} />
        {title ? (
          <View style={s.head}>
            <View style={s.titles}>
              <Text style={s.title} numberOfLines={2} accessibilityRole="header">
                {title}
              </Text>
              {sub ? <Text style={s.sub}>{sub}</Text> : null}
            </View>
            {/* the close X: 40 dp, level with the title (Back and a tap outside close it too) */}
            <Tap borderless hitSlop={4} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={s.x}>
              <Icon name="close" size={18} color={colors.textDim} />
            </Tap>
          </View>
        ) : sub ? (
          <Text style={[s.sub, s.subAlone]}>{sub}</Text>
        ) : null}
        <Body style={scroll ? {flexGrow: 0, flexShrink: 1} : undefined} contentContainerStyle={scroll ? {paddingBottom: footer ? 4 : kb ? 4 : insets.bottom + 16} : undefined}
          keyboardShouldPersistTaps="handled">
          <OnPane>{children}</OnPane>
        </Body>
        {footer ? (
          <View style={[s.foot, {paddingBottom: kb ? 4 : insets.bottom + 16}]}>
            <OnPane>{footer}</OnPane>
          </View>
        ) : null}
      </Animated.View>
    </Modal>
  );
}

/** A sheet's buttons: stacked, each as wide as the sheet, 48 tall, the main one FIRST (on top),
 *  "Cancel" / "Not now" under it as a glass button. One place, so every sheet ends the same way and
 *  a thumb finds the main action in the same spot (the website's .modal-foot on a phone; Apple HIG
 *  Alerts: the default button "at the top of a stack"). Given as the sheet's `footer` it stays in
 *  view while the body scrolls. `pad`: it stands in the body, whose side room is not already given. */
export function SheetButtons({children, pad, style}: {children?: React.ReactNode; pad?: boolean; style?: import('react-native').StyleProp<import('react-native').ViewStyle>}) {
  return <View style={[s.buttons, pad && {paddingHorizontal: GUTTER}, style]}>{children}</View>;
}

const TOP_R = 28;
const s = StyleSheet.create({
  buttons: {alignSelf: 'stretch', gap: 8, marginTop: 16},
  // the foot: the sheet's side room, a hair of space over the buttons' own 16
  foot: {paddingHorizontal: GUTTER + 4},
  head: {flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingLeft: GUTTER + 4, paddingRight: GUTTER - 2, marginBottom: 12},
  titles: {flex: 1, minWidth: 0, paddingTop: 5},
  x: {width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center'},
  backdrop: {...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.55)'},
  sheet: {
    position: 'absolute',
    bottom: 0,
    backgroundColor: '#141629',
    // the nav's body over the sheet's own dark gradient
    experimental_backgroundImage: `${RG_BODY}, linear-gradient(180deg, #1b1d36 0%, #121327 100%)`,
    borderTopLeftRadius: TOP_R,
    borderTopRightRadius: TOP_R,
    borderWidth: 1,
    // the full glass edge (the nav's): no light along the top, its split and rim as shadows, GlassRim's
    // ring and glint drawn on the kept (now transparent) border - so the sheet clips what it holds
    ...RG_SHEET,
    borderBottomWidth: 0,
    overflow: 'hidden',
    paddingTop: 10,
  },
  // the grabber: 36 x 4
  handle: {alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.3)', marginBottom: 12},
  title: {color: colors.text, fontSize: 20, fontWeight: '700', lineHeight: 26},
  sub: {color: colors.textDim, fontSize: 14, lineHeight: 20, marginTop: 4},
  subAlone: {paddingHorizontal: GUTTER + 4, marginBottom: 12},
});
