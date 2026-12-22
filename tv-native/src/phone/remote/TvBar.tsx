// A TV of yours is playing: a slim bar above the dock with what and where, a pause, and the remote
// behind the rest of it.
import React, {useEffect, useRef, useState} from 'react';
import {Animated, StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import {showToast} from '../../toast';
import {pushPhone} from '../nav';
import {IconBtn} from '../ui/Btn';
import {useDockHeight} from '../ui/Dock';
import {useStands} from '../ui/foot';
import Icon from '../ui/Icon';
import Pic from '../ui/Pic';
import Tap from '../ui/Tap';
import {colors, EASE, edge, motion, radius, type} from '../theme';
import {command, usePlayingTv} from './controller';

const HIGH = 68;
const FLAT = 48; // held sideways: one line, there is little height to give

export default function TvBar({tv}: {tv: NonNullable<ReturnType<typeof usePlayingTv>>}) {
  const {width, height} = useWindowDimensions();
  const flat = width > height;
  const high = flat ? FLAT : HIGH;
  const gap = flat ? 4 : 8;
  const bottom = useDockHeight() + gap;
  const up = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(up, {toValue: 1, duration: motion.in, easing: EASE, useNativeDriver: true}).start();
  }, [up]);
  useStands('tv', high + gap);
  const now = tv.state!.now!;
  // pressed, and the TV has not said so yet
  const [asked, setAsked] = useState<boolean | null>(null);
  useEffect(() => setAsked(null), [now.paused]);
  const paused = asked ?? !!now.paused;
  const toggle = async () => {
    setAsked(!paused);
    const r = await command(tv.deviceId, 'toggle');
    if (r.ok) return;
    setAsked(null);
    showToast(r.message || "That didn't work");
  };
  const name = now.showTitle || now.title || '';
  const where = `${paused ? 'Paused on' : 'On'} ${tv.name}`;
  return (
    <Animated.View style={[s.bar, flat && s.flat, {bottom, opacity: up, transform: [{translateY: up.interpolate({inputRange: [0, 1], outputRange: [HIGH + 20, 0]})}]}]}>
      <Tap uiId="tvbar.open" onPress={() => pushPhone('Remote', {deviceId: tv.deviceId})} accessibilityRole="button" accessibilityLabel={`${name}. ${where}. Open the remote`} style={s.go}>
        <View style={flat ? s.sign : s.pic}>
          <Icon name="tv" size={20} color={colors.textDim} />
          {flat ? null : <Pic from={[now.poster]} width={34} radius={8} />}
        </View>
        <View style={flat ? s.line : s.words}>
          <Text style={[type.name, flat && s.shrink]} numberOfLines={1}>
            {name}
          </Text>
          <Text style={[type.small, s.where, flat && s.shrink]} numberOfLines={1}>
            {where}
          </Text>
        </View>
      </Tap>
      <IconBtn icon={paused ? 'play' : 'pause'} says={paused ? 'Play' : 'Pause'} uiId="tvbar.playpause" color={colors.text} on onPress={toggle} />
    </Animated.View>
  );
}

const s = StyleSheet.create({
  bar: {position: 'absolute', left: 8, right: 8, height: HIGH, flexDirection: 'row', alignItems: 'center', gap: 4, padding: 8, borderRadius: radius.button, backgroundColor: colors.panel, ...edge},
  flat: {height: FLAT, paddingVertical: 2},
  sign: {width: 34, alignItems: 'center'},
  line: {flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: 12},
  shrink: {flexShrink: 1},
  go: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: 13},
  pic: {width: 34, height: 51, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.picture},
  words: {flex: 1, minWidth: 0},
  where: {color: colors.textDim},
});
