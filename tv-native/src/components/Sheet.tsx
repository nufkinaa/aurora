// Whatever opens over a page opens here: a dark panel at the right that bleeds into the darkened page,
// as the rail does at the left. Focus stays inside; Back closes. A menu, a question, a form and a list of
// people are all this one panel, so there is one place to look and one way out.
import React, {createContext, useCallback, useEffect, useRef} from 'react';
import {Animated, BackHandler, ScrollView, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import {NavigationContext} from '@react-navigation/native';
import {useKeyTrap} from '../focus';
import theme, {EASE, useTvMetrics} from '../theme';

const {colors, fontSize, motion, nav, spacing} = theme;
// A panel's list melts at both ends. The platform draws that at every place, also at the list's own
// ends, so its first and last line keep this much clear.
export const LIST_FADE = {start: 12, end: 28};
/** Brings the focus back into the panel, to what had it last. */
export const PanelFocus = createContext(() => {});

export default function Sheet({
  title,
  sub,
  head,
  width = 344,
  overFilm,
  onClose,
  scrollRef,
  own,
  footer,
  children,
}: {
  title?: string;
  // Under the title: what this is about, one or two short lines.
  sub?: string | null;
  // In place of the title (a picture, a face).
  head?: React.ReactNode;
  // Of the content, without the edges.
  width?: number;
  // Beside a film that goes on playing: the page is not darkened.
  overFilm?: boolean;
  onClose: () => void;
  scrollRef?: React.Ref<ScrollView>;
  // The children scroll by themselves (a long list that is drawn as it comes into view).
  own?: boolean;
  // Stays in view under the scrolling body.
  footer?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const page = React.useContext(NavigationContext); // (none: above every page)
  useKeyTrap(true);
  const inside = useRef<{requestTVFocus?: () => void} | null>(null);
  const back = useCallback(() => inside.current?.requestTVFocus?.(), []);
  useEffect(() => {
    const sub_ = BackHandler.addEventListener('hardwareBackPress', () => {
      if (page && !page.isFocused()) return false; // (a film sent from the phone lies over its page: Back is the film's)
      onClose();
      return true;
    });
    return () => sub_.remove();
  }, [onClose, page]);
  const {width: winW} = useTvMetrics();
  const come = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(come, {toValue: 1, duration: motion.med, easing: EASE, useNativeDriver: true}).start();
  }, [come]);
  const w = Math.min(width, winW - 2 * spacing.pageX) + spacing.xl + spacing.pageX;
  return (
    <View style={styles.over}>
      {overFilm ? null : <Animated.View style={[styles.wash, {opacity: come}]} />}
      <Animated.View
        style={[
          styles.panel,
          {width: w + nav.feather, opacity: come, transform: [{translateX: come.interpolate({inputRange: [0, 1], outputRange: [44, 0]})}]},
          {experimental_backgroundImage: `linear-gradient(90deg, rgba(9,9,16,0) 0px, ${nav.body} ${nav.feather}px, ${nav.body} 100%)`},
        ]}>
        <TVFocusGuideView ref={inside as never} autoFocus trapFocusUp trapFocusDown trapFocusLeft trapFocusRight style={styles.inside}>
          {head ?? (title ? (
            <Text style={styles.title} numberOfLines={3}>
              {title}
            </Text>
          ) : null)}
          {sub ? (
            <Text style={styles.sub} numberOfLines={3}>
              {sub}
            </Text>
          ) : null}
          {own ? (
            <View style={styles.body}>{children}</View>
          ) : (
            <ScrollView ref={scrollRef} style={styles.body} contentContainerStyle={sheetStyles.body} showsVerticalScrollIndicator={false} fadingEdgeLength={LIST_FADE}>
              <PanelFocus.Provider value={back}>{children}</PanelFocus.Provider>
            </ScrollView>
          )}
          {footer ? <View style={styles.footer}>{footer}</View> : null}
        </TVFocusGuideView>
      </Animated.View>
    </View>
  );
}

// What a panel says before its lines.
export const Say = ({children, faint}: {children: React.ReactNode; faint?: boolean}) => <Text style={[styles.say, faint && styles.faint]}>{children}</Text>;
export const Wrong = ({children}: {children: React.ReactNode}) => <Text style={[styles.say, styles.wrong]}>{children}</Text>;
// The heading of a group of lines.
export const Group = ({children}: {children: string}) => <Text style={styles.group}>{children}</Text>;

export const sheetStyles = StyleSheet.create({
  // the content of the body, also of a list that scrolls by itself
  body: {paddingHorizontal: 13, paddingTop: LIST_FADE.start, paddingBottom: LIST_FADE.end, gap: 2},
  // the answers of a question, one under the other
  answers: {gap: 10, marginTop: spacing.lg},
  input: {
    backgroundColor: 'rgba(226,222,255,0.07)',
    borderRadius: 14,
    borderWidth: 2,
    borderColor: 'transparent',
    color: colors.text,
    fontSize: 17,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  inputOn: {borderColor: colors.white, backgroundColor: 'rgba(226,222,255,0.1)'},
});

const styles = StyleSheet.create({
  over: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 500, elevation: 500},
  wash: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(5,5,10,0.62)'},
  panel: {position: 'absolute', top: 0, right: 0, bottom: 0},
  inside: {flex: 1, justifyContent: 'center', paddingLeft: nav.feather + spacing.xl, paddingRight: spacing.pageX, paddingVertical: spacing.pageY + 5},
  title: {color: colors.text, fontSize: 24, lineHeight: 30, fontWeight: '700'},
  sub: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 22, marginTop: 4},
  // reaches past the words by what a line's white needs, and gives it back as padding
  body: {flexGrow: 0, flexShrink: 1, marginHorizontal: -13, marginTop: spacing.md - 4, marginBottom: -LIST_FADE.end},
  footer: {marginTop: spacing.lg, gap: 10},
  say: {color: colors.text, fontSize: fontSize.body, lineHeight: 24, marginBottom: 10},
  faint: {color: colors.textDim, fontSize: 15, lineHeight: 22, marginTop: spacing.sm},
  wrong: {color: colors.bad, marginTop: spacing.sm},
  group: {color: colors.textDim, fontSize: 15, lineHeight: 20, fontWeight: '600', marginTop: spacing.md, marginBottom: 4},
});
