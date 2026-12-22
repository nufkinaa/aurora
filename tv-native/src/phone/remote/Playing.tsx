// What the TV plays: its picture, its name, the line of the film, the keys and the tools.
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {AccessibilityActionEvent, Animated, PanResponder, StyleSheet, Text, View} from 'react-native';
import {fmt} from '../../playback/session';
import type {NowState} from '../../remote/protocol';
import LightLine from '../player/LightLine';
import {colors, FIXED, type} from '../theme';
import {IconBtn, Tool} from '../ui/Btn';
import Icon from '../ui/Icon';
import Pic from '../ui/Pic';
import Tap from '../ui/Tap';
import {secondAt, skipTo, subOf} from './remoteRules';
import type {Tv} from './useTv';

const TICK_MS = 500;
const STEP_S = 10;
const LINE = {zone: 44, line: 6, dot: 18};

/** The line of the film. It follows the finger; the TV hears of it once, when the finger leaves. */
function SeekLine({tv, can}: {tv: Tv; can: boolean}) {
  const x = useRef(new Animated.Value(0)).current;
  const [wide, setWide] = useState(0);
  const [held, setHeld] = useState<number | null>(null);
  const [, tick] = useState(0);
  const live = useRef({wide, tv, can, x: 0});
  Object.assign(live.current, {wide, tv, can});
  const {still, duration} = tv;
  useEffect(() => {
    if (still || held != null) return;
    const t = setInterval(() => tick(n => n + 1), TICK_MS);
    return () => clearInterval(t);
  }, [still, held]);
  const sec = held ?? tv.at();
  useEffect(() => x.setValue(duration ? Math.max(0, Math.min(1, sec / duration)) : 0), [x, sec, duration]);

  const pan = useMemo(() => {
    const at = (px: number) => secondAt(px, live.current.wide, live.current.tv.duration);
    const may = () => live.current.can && live.current.tv.duration > 0;
    return PanResponder.create({
      onStartShouldSetPanResponder: may,
      onMoveShouldSetPanResponder: may,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: e => {
        live.current.x = e.nativeEvent.locationX;
        setHeld(at(live.current.x));
      },
      onPanResponderMove: (_, g) => setHeld(at(live.current.x + g.dx)),
      onPanResponderRelease: (_, g) => {
        live.current.tv.seek(at(live.current.x + g.dx));
        setHeld(null);
      },
      onPanResponderTerminate: () => setHeld(null),
    });
  }, []);
  const act = (e: AccessibilityActionEvent) => {
    if (can) tv.seek(skipTo(tv.at(), e.nativeEvent.actionName === 'increment' ? STEP_S : -STEP_S, duration));
  };
  return (
    <View>
      <View
        style={s.zone}
        onLayout={e => setWide(e.nativeEvent.layout.width)}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Where the film is"
        accessibilityValue={{text: duration ? `${fmt(sec)} of ${fmt(duration)}` : fmt(sec)}}
        accessibilityActions={[{name: 'increment'}, {name: 'decrement'}]}
        onAccessibilityAction={act}
        testID="line"
        {...pan.panHandlers}>
        <LightLine x={x} wide={wide} height={LINE.line} dot={can ? LINE.dot : 0} />
      </View>
      <View style={s.times} importantForAccessibility="no-hide-descendants">
        <Text style={s.time} maxFontSizeMultiplier={FIXED}>
          {fmt(sec)}
        </Text>
        <Text style={s.time} maxFontSizeMultiplier={FIXED}>
          {duration ? `−${fmt(Math.max(0, duration - sec))}` : ''}
        </Text>
      </View>
    </View>
  );
}

type Props = {
  tv: Tv;
  now: NowState;
  /** no room for the picture */
  short: boolean;
  /** how far up it reaches: behind the bar and the clock */
  above: number;
  width: number;
  side: number;
  onSubs: () => void;
  onSound: () => void;
};

export default function Playing({tv, now, short, above, width, side, onSubs, onSound}: Props) {
  const sub = subOf(now);
  const pics = [now.backdrop, now.poster].filter(Boolean);
  return (
    <View style={[s.root, (short || !pics.length) && s.centred]}>
      {short || !pics.length ? null : (
        <View style={[s.stage, {marginTop: -above}]}>
          <Pic key={pics[0]} from={pics} width={width} />
          <View style={s.fades} />
        </View>
      )}
      <View style={{paddingHorizontal: side}}>
        {short || !pics.length ? null : <View style={[s.under, {left: -side, right: -side}]} pointerEvents="none" />}
        <View style={short && s.oneLine}>
          <Text style={short ? [type.row, s.shrinks] : s.title} numberOfLines={short ? 1 : 2} accessibilityRole="header">
            {now.showTitle || now.title}
          </Text>
          {sub ? (
            <Text style={[type.body, short ? s.shrinks : s.sub]} numberOfLines={1}>
              {sub}
            </Text>
          ) : null}
        </View>
        <SeekLine tv={tv} can={now.canSeek && now.duration > 0} />
        <View style={[s.keys, short && s.keysShort]}>
          <IconBtn uiId="remote.skip" says="Back 10 seconds" onPress={() => tv.skip(-STEP_S)} style={s.jump}>
            <Icon name="back10" size={34} />
          </IconBtn>
          <Tap uiId="remote.playpause" accessibilityRole="button" accessibilityLabel={tv.paused ? 'Play' : 'Pause'} onPress={tv.toggle} style={[s.play, short && s.playShort]}>
            <Icon name={tv.paused ? 'play' : 'pause'} size={38} color={colors.onPrimary} />
          </Tap>
          <IconBtn uiId="remote.skip" says="Forward 10 seconds" onPress={() => tv.skip(STEP_S)} style={s.jump}>
            <Icon name="forward10" size={34} />
          </IconBtn>
        </View>
        <View style={s.tools}>
          {now.subs.length ? <Tool icon="cc" label="Subtitles" uiId="remote.subtitles" on={!!now.sub} onPress={onSubs} style={s.tool} /> : null}
          {now.audios.length > 1 ? <Tool icon="volume" label="Sound" uiId="remote.audio" onPress={onSound} style={s.tool} /> : null}
          {now.hasNext ? <Tool icon="next" label="Next episode" uiId="remote.next" onPress={() => tv.cmd('next')} style={s.tool} /> : null}
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1, justifyContent: 'flex-end'},
  centred: {justifyContent: 'center'},
  stage: {flex: 1},
  // (its foot is the page's dark, and below it that dark thins out until the sky is there)
  fades: {...StyleSheet.absoluteFill, experimental_backgroundImage: `linear-gradient(180deg, rgba(7,7,13,0.55), rgba(7,7,13,0) 26%, rgba(7,7,13,0) 60%, ${colors.bg})`},
  under: {position: 'absolute', top: 0, height: 170, experimental_backgroundImage: `linear-gradient(180deg, ${colors.bg}, rgba(7,7,13,0))`},
  title: {...type.sheet, marginTop: 12, fontSize: 26, lineHeight: 31, letterSpacing: -0.75},
  sub: {marginTop: 4},
  oneLine: {flexDirection: 'row', alignItems: 'baseline', gap: 12},
  shrinks: {flexShrink: 1},
  zone: {height: LINE.zone, justifyContent: 'center', marginTop: 4},
  times: {flexDirection: 'row', justifyContent: 'space-between', marginTop: -4},
  time: {color: colors.textDim, fontSize: 15.2, lineHeight: 20, fontVariant: ['tabular-nums']},
  keys: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 30, marginTop: 10, marginBottom: 18},
  keysShort: {marginTop: 0, marginBottom: 6},
  jump: {width: 64, height: 64, borderRadius: 22},
  play: {width: 84, height: 84, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary},
  playShort: {width: 64, height: 64, borderRadius: 21},
  tools: {flexDirection: 'row', justifyContent: 'center', alignItems: 'flex-start'},
  tool: {minWidth: 98},
});
