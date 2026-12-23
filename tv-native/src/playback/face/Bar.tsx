// The bar over the film: its name, how much is left, the light with the sun at the place, and a row of
// buttons. While the marker moves, the small picture of that second stands over it in place of the name.
import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Animated, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import Btn from '../../components/Btn';
import Focusable from '../../components/Focusable';
import Icon from '../../components/Icon';
import theme, {EASE, useTvMetrics} from '../../theme';
import {hasEpisodes, lineOf, nameOf} from '../parts/label';
import {Live} from '../liveValue';
import {glidePlace, HOLD_SAFETY_MS} from '../scrubAccel';
import {thumbLeft} from '../scrubPreview';
import ScrubThumb, {thumbOuterWidth} from '../ScrubThumb';
import {fmt, Session} from '../session';
import {LightTo} from './Light';
import {BAR_FOOT, LINE, LINE_AT, LINE_ON, NAMES_AT, REACH, SHADE, useZone} from './place';

const {colors, fontSize, motion, spacing} = theme;
const THUMB_W = 192;
const TIME_W = 160; // the time alone, where there are no pictures

const share = (at: number, all: number) => (all > 0 ? Math.max(0, Math.min(1, at / all)) : 0);

// Where the sun stands on the line, in dp. While a key is held it goes there without JavaScript, on every
// frame: drawn from here it came to half of them on a Mi TV.
const useSun = (p: Session, width: number) => {
  const place = () => {
    const m = p.marker.get();
    return share(m ? m.t : p.s.seekPreview ?? p.s.current, p.s.duration) * width;
  };
  const [x] = useState(() => new Animated.Value(place(), {useNativeDriver: true}));
  const stand = useRef(() => {});
  stand.current = () => {
    if (!p.glide.get()) x.setValue(place());
  };
  const now = place();
  useLayoutEffect(() => stand.current(), [now]);
  useEffect(() => {
    const go = () => {
      const h = p.glide.get();
      if (!h) return stand.current();
      const all = p.s.duration;
      const gone = Date.now() - h.at; // (the bar may have come with the hold)
      const at = (ms: number) => share(glidePlace(h, gone + ms, all), all) * width;
      const from = at(0);
      const way = at(HOLD_SAFETY_MS) - from;
      x.setValue(from); // (the hold began with a step)
      if (way) Animated.timing(x, {toValue: from + way, duration: HOLD_SAFETY_MS, easing: u => (at(u * HOLD_SAFETY_MS) - from) / way, useNativeDriver: true, isInteraction: false}).start();
    };
    if (p.glide.get()) go();
    const off = [p.marker.subscribe(() => stand.current()), p.glide.subscribe(go)];
    return () => off.forEach(stop => stop());
  }, [p, x, width]);
  return x;
};

// (memo: drawn again while the sun moves by itself, it would jump back for a frame)
const Marks = React.memo(function Marks({x, width, on, notches}: {x: Animated.Value; width: number; on?: boolean; notches: string}) {
  const h = on ? LINE_ON : LINE;
  const r = on ? 9 : 6;
  return (
    <View style={{width, height: REACH, justifyContent: 'center'}}>
      <LightTo x={x} width={width} height={h} />
      {notches ? notches.split(' ').map(n => <View key={n} style={[styles.notch, {height: h, top: (REACH - h) / 2, left: Number(n) * width - 1.5}]} />) : null}
      <Animated.View style={[styles.sun, on && styles.sunOn, {width: 2 * r, height: 2 * r, borderRadius: r, top: REACH / 2 - r, transform: [{translateX: x.interpolate({inputRange: [0, width], outputRange: [-r, width - r]})}]}]} />
    </View>
  );
});
const Track = ({p, x, width, on}: {p: Session; x: Animated.Value; width: number; on?: boolean}) => {
  const {duration} = p.s;
  const intro = p.intro || p.autoIntro;
  const notches = [intro?.start, intro?.end, p.credits].filter((t): t is number => t != null && t > 1 && t < duration - 1);
  return <Marks x={x} width={width} on={on} notches={notches.map(t => share(t, duration)).join(' ')} />;
};

// What the marker points at: over the sun, and kept inside the line.
const Aim = React.memo(function Aim({p, x, pics, hint, width}: {p: Session; x: Animated.Value; pics: Session['s']['pics']; hint: Session['s']['hint']; width: number}) {
  const w = pics ? thumbOuterWidth(THUMB_W) : TIME_W;
  return (
    <Animated.View style={[styles.aim, {width: w, transform: [{translateX: x.interpolate({inputRange: [w / 2, width - w / 2], outputRange: [0, thumbLeft(1, width, w)], extrapolate: 'clamp'})}]}]}>
      <Live value={p.marker}>
        {m =>
          m ? (
            <>
              {pics ? <ScrubThumb index={pics.index} sources={pics.sources} t={m.t} width={THUMB_W} showTime={false} /> : null}
              <View style={styles.aimWords}>
                <Text style={styles.aimTime}>{fmt(m.t)}</Text>
                {hint ? <Text style={styles.aimBy}>{`${hint.dir < 0 ? '−' : '+'}${hint.label}`}</Text> : null}
              </View>
            </>
          ) : null
        }
      </Live>
    </Animated.View>
  );
});

const Names = ({p}: {p: Session}) => {
  const {paused, party} = p.s;
  const line = lineOf(p);
  const here = party ? party.members.filter(m => !m.away).length : 0;
  return (
    <View style={styles.names}>
      <View style={styles.own}>
        <View style={styles.nameRow}>
          {paused ? <Icon name="pause" size={20} color={colors.text} /> : null}
          <Text style={styles.name} numberOfLines={1}>
            {nameOf(p)}
          </Text>
        </View>
        <Text style={styles.line} numberOfLines={1}>
          {line}
        </Text>
      </View>
      <View style={styles.right}>
        {here ? <Text style={styles.line}>{here > 1 ? `Watching together, ${here} here` : 'Watching together'}</Text> : null}
        <Left p={p} />
      </View>
    </View>
  );
};
const Left = ({p}: {p: Session}) => {
  const {current, duration, seekPreview} = p.s;
  return (
    <Live value={p.marker}>
      {m => <Text style={styles.left}>{duration ? `−${fmt(duration - (m ? m.t : seekPreview ?? current))}` : ''}</Text>}
    </Live>
  );
};

export default function Bar({p, hidden, trackRef}: {p: Session; hidden: boolean; trackRef: React.Ref<unknown>}) {
  const s = p.s;
  const {width: screenW} = useTvMetrics();
  const width = screenW - 2 * spacing.pageX;
  const x = useSun(p, width);
  const come = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(come, {toValue: 1, duration: motion.fast, easing: EASE, useNativeDriver: true, isInteraction: false}).start();
  }, [come]);
  const onTrack = useZone(p, 'scrub');
  const onRow = useZone(p, 'row');
  const inRow = (on: boolean) => {
    onRow(on);
    if (on) p.show(); // (longer, for someone who reads the buttons)
  };
  const {next} = s;
  return (
    // (two views: a plain opacity in place of the animated one never reaches the screen. Never collapsed:
    // a view that comes and goes with the opacity moves its children, and the focus with them.)
    <View collapsable={false} style={[styles.bar, hidden && styles.gone]} pointerEvents="box-none">
      <Animated.View style={[styles.bar, {opacity: come}]} pointerEvents="box-none">
        <View style={styles.shade} />
        <View style={styles.over}>
          <Live value={p.marker}>{m => (m?.thumb ? <Aim p={p} x={x} pics={s.pics} hint={s.hint} width={width} /> : <Names p={p} />)}</Live>
        </View>
        <TVFocusGuideView trapFocusLeft trapFocusRight style={styles.track}>
          <Focusable
            ref={trackRef as never}
            uiId="player.scrub"
            noScale
            ring="none"
            hasTVPreferredFocus
            accessibilityLabel={`${nameOf(p)}, ${s.paused ? 'paused' : 'playing'}`}
            onFocusChange={onTrack}
            onPress={p.scrubOk}
            style={styles.reach}
            focusOverlay={<Track p={p} x={x} width={width} on />}>
            <Track p={p} x={x} width={width} />
          </Focusable>
        </TVFocusGuideView>
        <TVFocusGuideView autoFocus trapFocusLeft trapFocusRight style={styles.row}>
          {hasEpisodes(p) ? <Btn small uiId="player.episodes.open" icon="series" label="Episodes" onFocusChange={inRow} onPress={() => p.open('episodes')} /> : null}
          {next ? <Btn small uiId="player.next" icon="skip" label="Next episode" onFocusChange={inRow} onPress={() => p.goNext(next, false)} /> : null}
          <Btn small uiId="player.subtitles.open" icon="cc" label="Subtitles and sound" onFocusChange={inRow} onPress={() => p.open('sound')} />
          <Btn small uiId="player.settings.open" icon="gear" label="Settings" onFocusChange={inRow} onPress={() => p.open('gear')} />
          {s.paused && s.item ? <Btn small uiId="player.xray" icon="people" label="Who is this?" onFocusChange={inRow} onPress={() => p.open('who')} /> : null}
        </TVFocusGuideView>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {position: 'absolute', left: 0, right: 0, bottom: 0, height: 320},
  gone: {opacity: 0},
  shade: {position: 'absolute', left: 0, right: 0, bottom: 0, height: 250, experimental_backgroundImage: SHADE},
  over: {position: 'absolute', left: spacing.pageX, right: spacing.pageX, bottom: NAMES_AT},
  names: {flexDirection: 'row', alignItems: 'flex-end', gap: spacing.xl},
  own: {flex: 1, minWidth: 0},
  nameRow: {flexDirection: 'row', alignItems: 'center', gap: 10},
  name: {color: colors.text, fontSize: 24, lineHeight: 30, fontWeight: '700', flexShrink: 1},
  line: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 22, fontWeight: '500'},
  right: {alignItems: 'flex-end'},
  left: {color: colors.text, fontSize: 20, lineHeight: 26, fontWeight: '600', fontVariant: ['tabular-nums']},
  aim: {alignItems: 'center'},
  aimWords: {flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: 10, marginTop: 6},
  aimTime: {color: colors.text, fontSize: 20, lineHeight: 26, fontWeight: '700', fontVariant: ['tabular-nums']},
  aimBy: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 22, fontWeight: '600'},
  // (the reserved 3 dp of its border stand outside the light, so the light ends at the safe inset)
  track: {position: 'absolute', left: spacing.pageX - 3, right: spacing.pageX - 3, bottom: LINE_AT - 3},
  reach: {borderRadius: 0},
  notch: {position: 'absolute', width: 3, backgroundColor: 'rgba(7,7,13,0.85)'},
  sun: {position: 'absolute', left: 0, backgroundColor: colors.white},
  sunOn: {boxShadow: '0 0 14px 3px rgba(232,240,255,0.6)'},
  row: {position: 'absolute', left: spacing.pageX, right: spacing.pageX, bottom: BAR_FOOT, flexDirection: 'row', gap: 10},
});
