// The one panel of the phone app: it rises from the foot of the screen, follows the finger
// (android .../phone/SheetView.kt), and goes by a pull down, by Back and by a tap beside it. The title and
// the foot stay; what is between them scrolls. Something inside sends it away with useCloseSheet().
import React, {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react';
import {Keyboard, Modal, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import AuroraSheet from '../../specs/AuroraSheetNativeComponent';
import Btn, {IconBtn} from './Btn';
import {colors, edge, radius, ramp, type} from '../theme';

type Close = (then?: () => void) => void;
const CloseCtx = createContext<Close>(then => then?.());
/** Sends the sheet this stands in away, then does `then` (which may open another). */
export const useCloseSheet = () => useContext(CloseCtx);
/** The field a sheet opens with. (Android brings the keyboard only to a window that has settled: asked for
 *  as the sheet rises, and again until it has come. A field's own `autoFocus` asks once, too soon.) */
export function useFirstField(wanted = true) {
  const field = useRef<TextInput>(null);
  useEffect(() => {
    if (!wanted) return;
    let asked = 0;
    let t = setTimeout(function ask() {
      const f = field.current;
      if (!f || asked === 5 || Keyboard.isVisible() || (asked && !f.isFocused())) return;
      if (asked++) f.blur();
      f.focus();
      t = setTimeout(ask, 600);
    }, 300);
    return () => clearTimeout(t);
  }, [wanted]);
  return field;
}
/** The button that does nothing but that: Cancel, Not now. */
export function CloseBtn(p: Omit<React.ComponentProps<typeof Btn>, 'onPress'>) {
  const close = useCloseSheet();
  return <Btn {...p} onPress={() => close()} />;
}

type Props = {
  /** left out: it is up as long as it is mounted */
  visible?: boolean;
  /** it has gone */
  onClose: () => void;
  title?: string;
  sub?: string | null;
  /** beside the title: a face, a poster */
  before?: React.ReactNode;
  children?: React.ReactNode;
  /** false: what is inside scrolls by itself (a list with `nestedScrollEnabled`). With no `pad` and no
   *  `footer` it runs to the edge of the screen and leaves room at its own end (useSheetEnd) */
  scroll?: boolean;
  /** stays in view under the scrolling part: the buttons (Btn's Stack) */
  footer?: React.ReactNode;
  /** room at the sides of what it holds */
  pad?: number;
};

/** What a list that runs to the edge of the screen leaves free after its last line. */
export const useSheetEnd = () => useSafeAreaInsets().bottom + 14;

/** The room at its sides. */
export const PAD = 20;
// a field that is typed in stands this far over the keyboard: its word under it and the button's top
const OVER_KEYS = 64;
/** Less than this above the keyboard is a short phone. */
const SHORT = 420;
type Placed = {getBoundingClientRect?: () => {top: number; bottom: number}} | null;
const WIDEST = 560;
/** How wide what it holds is. */
export const useSheetRoom = () => Math.min(useWindowDimensions().width, WIDEST) - 2 * PAD;

export default function Sheet({visible = true, onClose, title, sub, before, children, scroll = true, footer, pad = PAD}: Props) {
  const insets = useSafeAreaInsets();
  const {height, width} = useWindowDimensions();
  const [up, setUp] = useState(visible);
  const [open, setOpen] = useState(true);
  // it went by itself and its owner has not heard yet
  const spent = useRef(false);
  const then = useRef<(() => void) | undefined>(undefined);
  if (!visible) spent.current = false;
  if (visible && !up && !spent.current) {
    setUp(true);
    setOpen(true);
  }
  useEffect(() => {
    if (!visible) setOpen(false);
  }, [visible]);
  const close = useCallback<Close>(next => {
    // (what was chosen happens, also when Back or the shade is pressed while it leaves)
    then.current = then.current || next;
    setOpen(false);
  }, []);
  const gone = () => {
    spent.current = visible;
    setUp(false);
    if (visible) onClose();
    const next = then.current;
    then.current = undefined;
    // (after its owner took it down: only one sheet is up at a time)
    if (next) setTimeout(next, 0);
  };

  // what it held stays on it while it leaves
  const last = useRef({title, sub, before, children, footer});
  if (visible) last.current = {title, sub, before, children, footer};
  const now = last.current;

  const [keys, setKeys] = useState(0);
  useEffect(() => {
    if (!up) return;
    const show = Keyboard.addListener('keyboardDidShow', e => setKeys(Math.max(0, e.endCoordinates?.height || 0)));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeys(0));
    return () => {
      show.remove();
      hide.remove();
      setKeys(0);
    };
  }, [up]);

  // Android moves what is typed in into the sheet's view, and part of that is under the keyboard
  const body = useRef<ScrollView>(null);
  const at = useRef(0);
  const reveal = useCallback(() => {
    if (!keys) return;
    const field = (TextInput.State.currentlyFocusedInput() as unknown as Placed)?.getBoundingClientRect?.();
    const view = (body.current?.getNativeScrollRef() as unknown as Placed)?.getBoundingClientRect?.();
    if (!field || !view) return;
    const hidden = field.bottom + OVER_KEYS - (view.bottom - keys - insets.bottom);
    if (hidden > 0) body.current?.scrollTo({y: at.current + Math.min(hidden, field.top - view.top)});
  }, [keys, insets.bottom]);
  useEffect(() => {
    if (!keys) return;
    const t = setTimeout(reveal, 80);
    return () => clearTimeout(t);
  }, [keys, reveal]);

  if (!up) return null;
  const foot = keys ? keys + insets.bottom + 10 : insets.bottom + 14;
  const inside = {paddingHorizontal: pad, paddingBottom: now.footer ? 8 : scroll || pad ? foot : 0};
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => close()}>
      <AuroraSheet style={s.ground} open={open} scrim={colors.scrim} onGone={gone}>
        <View style={[s.panel, {width: Math.min(width, WIDEST), maxHeight: height - insets.top - 28}]} accessibilityViewIsModal>
          <CloseCtx.Provider value={close}>
            <View style={s.grab} />
            {now.title ? (
              <View style={s.head}>
                {now.before ? <View style={s.before}>{now.before}</View> : null}
                <View style={[s.titles, !!now.before && s.middle]}>
                  <Text style={type.sheet} accessibilityRole="header">
                    {now.title}
                  </Text>
                  {/* (a short phone needs its place while something is typed) */}
                  {now.sub && !(keys && height - keys < SHORT) ? <Text style={[type.body, s.sub]}>{now.sub}</Text> : null}
                </View>
                <IconBtn icon="close" small says="Close" onPress={() => close()} />
              </View>
            ) : (
              <View style={s.noHead} />
            )}
            {scroll ? (
              <ScrollView
                ref={body}
                onScroll={e => void (at.current = e.nativeEvent.contentOffset.y)}
                scrollEventThrottle={16}
                onFocus={() => void setTimeout(reveal, 80)}
                style={s.body}
                contentContainerStyle={inside}
                nestedScrollEnabled
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                overScrollMode="never">
                {now.children}
              </ScrollView>
            ) : (
              <View style={[s.body, inside]}>{now.children}</View>
            )}
            {now.footer ? <View style={{paddingHorizontal: PAD, paddingTop: 10, paddingBottom: foot}}>{now.footer}</View> : null}
          </CloseCtx.Provider>
        </View>
      </AuroraSheet>
    </Modal>
  );
}

const s = StyleSheet.create({
  ground: {...StyleSheet.absoluteFill, justifyContent: 'flex-end', alignItems: 'center'},
  panel: {borderTopLeftRadius: radius.panel, borderTopRightRadius: radius.panel, overflow: 'hidden', backgroundColor: colors.panel, experimental_backgroundImage: ramp.panel, ...edge},
  grab: {alignSelf: 'center', width: 38, height: 5, borderRadius: 3, marginTop: 9, backgroundColor: 'rgba(226,222,255,0.28)'},
  head: {flexDirection: 'row', alignItems: 'flex-start', gap: 16, paddingTop: 12, paddingLeft: PAD, paddingRight: 8, paddingBottom: 6},
  noHead: {height: 10},
  titles: {flex: 1, minWidth: 0, paddingTop: 9},
  before: {paddingTop: 2, paddingBottom: 8},
  middle: {alignSelf: 'center', paddingTop: 0},
  sub: {marginTop: 3},
  body: {flexGrow: 0, flexShrink: 1},
});
