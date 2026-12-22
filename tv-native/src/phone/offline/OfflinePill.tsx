// The one calm line while Aurora is out of reach: which of the two it is, and the way to what still plays.
// Not over a film or the remote, and not on Downloads, which says it itself.
import React, {useEffect, useRef} from 'react';
import {Animated, StyleSheet, Text, View} from 'react-native';
import {useApp} from '../../AppContext';
import {useMe} from '../../navSection';
import {pushPhone} from '../nav';
import {useTab} from '../tabs';
import {useDockHeight} from '../ui/Dock';
import {useStands} from '../ui/foot';
import Tap from '../ui/Tap';
import {colors, edge, FIXED, motion, radius, size, type} from '../theme';
import {awayWords, useAway} from './reach';

const HIDDEN = ['Player', 'OfflinePlayer', 'Remote', 'Downloads'];

export default function OfflinePill({route}: {route: string}) {
  const away = useAway();
  const tab = useTab();
  const dock = useDockHeight();
  const kids = !!useMe(useApp().profileId)?.kids;
  const shown = !!away && !HIDDEN.includes(route) && !(route === 'Home' && tab === 'downloads');
  const up = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (shown) Animated.timing(up, {toValue: 1, duration: motion.screen, useNativeDriver: true}).start();
    else up.setValue(0);
  }, [shown, up]);
  useStands('line', shown ? size.tap + 14 : 0);
  if (!shown) return null;
  return (
    <View pointerEvents="box-none" style={[s.wrap, {bottom: dock + 14}]}>
      <Animated.View accessibilityLiveRegion="polite" style={[s.line, {opacity: up}]}>
        <Text style={[type.body, s.words]} numberOfLines={1} maxFontSizeMultiplier={FIXED}>
          {awayWords(away)}
        </Text>
        {kids ? null : (
          <Tap uiId="saved.rest.open" onPress={() => pushPhone('Downloads')} style={s.link} accessibilityRole="link" accessibilityLabel="Downloads">
            <Text style={type.buttonSmall} maxFontSizeMultiplier={FIXED}>
              Downloads
            </Text>
          </Tap>
        )}
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: {position: 'absolute', left: 12, right: 12, alignItems: 'center'},
  line: {flexDirection: 'row', alignItems: 'center', minHeight: size.tap, paddingHorizontal: 18, borderRadius: radius.button, backgroundColor: colors.toast, elevation: 8, ...edge},
  words: {flexShrink: 1, fontSize: 15},
  link: {minHeight: size.tap, justifyContent: 'center', paddingLeft: 14},
});
