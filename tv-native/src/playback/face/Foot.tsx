// What is asked at the foot of the film: words at the left, the answers at the right, and under them the
// light, filling while something is about to begin by itself. It holds the focus; Back is always a no.
import React, {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react';
import {StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import Btn from '../../components/Btn';
import theme, {useTvMetrics} from '../../theme';
import {CountLight} from './Light';
import {LINE, SHADE} from './place';

const {colors, fontSize, spacing} = theme;

// A press that was meant for the film (a pause, the button that has just gone) answers nothing.
const DEAF_MS = 800;
const Heard = createContext<(run: () => void) => () => void>(run => run);
export const useHeard = () => useContext(Heard);
export const Hearing = ({children}: {children: React.ReactNode}) => {
  const from = useRef(Date.now());
  const heard = useCallback((run: () => void) => () => {
    if (Date.now() - from.current > DEAF_MS) run();
  }, []);
  return <Heard.Provider value={heard}>{children}</Heard.Provider>;
};

type Focus = React.Ref<unknown>;
/** One answer. The first of a card has the focus and is where it returns (`first`). */
export const Answer = ({label, uiId, primary, first, onPress}: {label: string; uiId?: string; primary?: boolean; first?: Focus; onPress: () => void}) => (
  <Btn ref={first} label={label} uiId={uiId} primary={primary} hasTVPreferredFocus={!!first} onPress={useHeard()(onPress)} />
);

export default function Foot({picture, kicker, title, sub, seconds, hold, children}: {
  picture?: React.ReactNode;
  kicker?: string | null;
  title: string;
  sub?: string | null;
  // until it begins by itself
  seconds?: number | null;
  hold?: boolean;
  children: React.ReactNode;
}) {
  const {width} = useTvMetrics();
  const [counts, setCounts] = useState(seconds);
  useEffect(() => setCounts(c => (seconds == null ? null : c ?? seconds)), [seconds]);
  return (
    <Hearing>
      <View style={styles.foot} pointerEvents="box-none">
        <View style={styles.shade} />
        <View style={styles.in}>
          {picture}
          <View style={styles.words}>
            {kicker ? (
              <Text style={styles.small} numberOfLines={1}>
                {kicker}
              </Text>
            ) : null}
            <Text style={styles.title} numberOfLines={2}>
              {title}
            </Text>
            {sub ? (
              <Text style={styles.small} numberOfLines={2}>
                {sub}
              </Text>
            ) : null}
          </View>
          <TVFocusGuideView autoFocus trapFocusUp trapFocusDown trapFocusLeft trapFocusRight style={styles.answers}>
            {children}
          </TVFocusGuideView>
        </View>
        {counts != null ? <CountLight seconds={counts} width={width - 2 * spacing.pageX} height={LINE} hold={hold} /> : <View style={styles.noLight} />}
      </View>
    </Hearing>
  );
}

const styles = StyleSheet.create({
  foot: {position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: spacing.pageX, paddingBottom: spacing.pageY + 8},
  shade: {position: 'absolute', left: 0, right: 0, bottom: 0, height: 270, experimental_backgroundImage: SHADE},
  in: {flexDirection: 'row', alignItems: 'flex-end', gap: 18, marginBottom: 20},
  // (a title alone stands level with the buttons beside it)
  words: {flex: 1, minWidth: 0, minHeight: 46, justifyContent: 'center'},
  small: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 22, fontWeight: '500'},
  title: {color: colors.text, fontSize: 24, lineHeight: 30, fontWeight: '700'},
  answers: {flexDirection: 'row', alignItems: 'flex-end', gap: 10},
  noLight: {height: LINE},
});
