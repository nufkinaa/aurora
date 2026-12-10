// A bottom sheet (Material's, in Aurora's dark glass): slides up over a dimmed
// page, a handle on top, Back or a tap outside closes it. Its content scrolls
// when it is taller than ~80% of the screen — down to the screen's edge, the
// gesture strip's room inside the scroll (a band 36 dp tall stood empty under
// the list before: ui-phone 2026-11-10). With the keyboard up the sheet rides on
// top of it (Android 15+ draws edge to edge, so the window no longer shrinks for
// the keyboard and a field in a sheet ended up under it).
// ONE layout for every sheet (2026-12-11): the grabber, the title, one line
// under it, the body (it scrolls), then the buttons STACKED full width with the
// main one on top (SheetButtons, below) and the gesture strip's room under
// them. What a sheet holds stands on a pane, so its controls take the pane's
// tint (ui/Surface.tsx).
import React, {useEffect, useRef, useState} from 'react';
import {Animated, Easing, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {colors, GUTTER, radius, RG_BODY, RG_SHEET} from '../theme';
import GlassRim from './GlassRim';
import {OnPane} from './Surface';

export default function Sheet({
  visible,
  onClose,
  title,
  sub,
  children,
  scroll = true,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  sub?: string;
  children?: React.ReactNode;
  scroll?: boolean;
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
            paddingBottom: kb ? kb + insets.bottom + 8 : scroll ? 0 : insets.bottom + 12,
            transform: [{translateY: y.interpolate({inputRange: [0, 1], outputRange: [0, 400]})}],
          },
        ]}>
        <GlassRim r={radius.xl + 6} edge={1} footless />
        <View style={s.handle} />
        {title ? (
          <Text style={s.title} numberOfLines={2}>
            {title}
          </Text>
        ) : null}
        {sub ? <Text style={s.sub}>{sub}</Text> : null}
        <Body style={scroll ? {flexGrow: 0, flexShrink: 1} : undefined} contentContainerStyle={scroll ? {paddingBottom: kb ? 4 : insets.bottom + 16} : undefined}
          keyboardShouldPersistTaps="handled">
          <OnPane>{children}</OnPane>
        </Body>
      </Animated.View>
    </Modal>
  );
}

/** A sheet's buttons: stacked, each as wide as the sheet, the main one FIRST (on top), a quiet
 *  "Cancel" / "Not now" last. One place, so every sheet ends the same way and a thumb finds the
 *  main action in the same spot (Apple HIG Alerts: "at the top of a stack"; Material 3: full-width
 *  actions in a bottom sheet). `pad`: the sheet's side room is not already given by its body. */
export function SheetButtons({children, pad, style}: {children?: React.ReactNode; pad?: boolean; style?: import('react-native').StyleProp<import('react-native').ViewStyle>}) {
  return <View style={[s.buttons, pad && {paddingHorizontal: GUTTER}, style]}>{children}</View>;
}

const s = StyleSheet.create({
  buttons: {alignSelf: 'stretch', gap: 8, marginTop: 16},
  backdrop: {...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.55)'},
  sheet: {
    position: 'absolute',
    bottom: 0,
    backgroundColor: '#141629',
    // the nav's body over the sheet's own dark gradient
    experimental_backgroundImage: `${RG_BODY}, linear-gradient(180deg, #1b1d36 0%, #121327 100%)`,
    borderTopLeftRadius: radius.xl + 6,
    borderTopRightRadius: radius.xl + 6,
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
  title: {color: colors.text, fontSize: 20, fontWeight: '700', lineHeight: 26, paddingHorizontal: GUTTER + 4, marginBottom: 4},
  sub: {color: colors.textDim, fontSize: 14, lineHeight: 20, paddingHorizontal: GUTTER + 4, marginBottom: 12},
});
