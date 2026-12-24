// The bar over the film: its name, how much is left, the light with the sun at the place, and a row of
// buttons. While the marker moves, the small picture of that second stands over it in place of the name.
import React, {useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore} from 'react';
import {Animated, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import Btn from '../../components/Btn';
import Focusable from '../../components/Focusable';
import Icon from '../../components/Icon';
import theme, {EASE, useTvMetrics} from '../../theme';
import {hasEpisodes, lineOf, nameOf} from '../parts/label';
import {glidePlace, holdLasts} from '../scrubAccel';
import {tileAt} from '../scrubPreview';
import ScrubThumb, {ScrubPics, thumbOuterWidth} from '../ScrubThumb';
import {fmt, Session} from '../session';
import {along, Light} from './Light';
import {BAR_FOOT, LINE, LINE_AT, LINE_ON, NAMES_AT, REACH, SHADE, useZone} from './place';

const {colors, fontSize, motion, spacing} = theme;
const THUMB_W = 192;
const TIME_W = 160; // the time alone, where there are no pictures

const share = (at: number, all: number) => (all > 0 ? Math.max(0, Math.min(1, at / all)) : 0);

type Marker = ReturnType<Session['marker']['get']>;
/** What the marker says, drawn again only when `read` answers something else. */
const useMarker = <T,>(p: Session, read: (m: Marker) => T): T => useSyncExternalStore(p.marker.subscribe, () => read(p.marker.get()));

const farOf = (p: Session) => {
  const m = p.marker.get();
  return share(m ? m.t : p.s.seekPreview ?? p.s.current, p.s.duration);
};
// How far along the line the sun stands, 0 to 1. While a key is held it goes there without JavaScript, on
// every frame: drawn from here it came to half of them on a Mi TV.
const useSun = (p: Session) => {
  const now = farOf(p);
  const [x] = useState(() => new Animated.Value(now, {useNativeDriver: true}));
  const stand = useCallback(() => {
    if (!p.glide.get()) x.setValue(farOf(p));
  }, [p, x]);
  useLayoutEffect(stand, [now, stand]);
  useEffect(() => {
    const go = () => {
      const h = p.glide.get();
      if (!h) return stand();
      const all = p.s.duration;
      const gone = Date.now() - h.at; // (the bar may have come with the hold)
      const long = holdLasts(h, all);
      const at = (ms: number) => share(glidePlace(h, gone + ms, all), all);
      const from = at(0);
      const way = at(long) - from;
      x.setValue(from); // (the hold began with a step)
      if (way) Animated.timing(x, {toValue: from + way, duration: long, easing: u => (at(u * long) - from) / way, useNativeDriver: true, isInteraction: false}).start();
    };
    if (p.glide.get()) go();
    const off = [p.marker.subscribe(stand), p.glide.subscribe(go)];
    return () => off.forEach(stop => stop());
  }, [p, x, stand]);
  return x;
};

// (memo, here and below: drawn again while the sun moves by itself, it would jump back for a frame.
// `marks`: the intro and the credits have changed)
const Track = React.memo(function Track({p, x, width, duration, on}: {p: Session; x: Animated.Value; width: number; duration: number; marks: number; on?: boolean}) {
  const h = on ? LINE_ON : LINE;
  const r = on ? 9 : 6;
  const intro = p.intro || p.autoIntro;
  const notches = [intro?.start, intro?.end, p.credits].filter((t): t is number => t != null && t > 1 && t < duration - 1);
  return (
    <View style={{width, height: REACH, justifyContent: 'center'}}>
      <Light share={x} width={width} height={h} />
      {notches.map(t => (
        <View key={t} style={[styles.notch, {height: h, top: (REACH - h) / 2, left: share(t, duration) * width - 1.5}]} />
      ))}
      <Animated.View style={[styles.sun, on && styles.sunOn, {width: 2 * r, height: 2 * r, borderRadius: r, top: REACH / 2 - r, transform: [{translateX: along(x, -r, width - r)}]}]} />
    </View>
  );
});

// What the marker points at.
const Thumb = React.memo(ScrubThumb);
const Picture = ({p, pics}: {p: Session; pics: ScrubPics}) => {
  const i = useMarker(p, m => tileAt(pics.index, m ? m.t : 0).i);
  return <Thumb index={pics.index} sources={pics.sources} t={i * pics.index.interval} width={THUMB_W} />;
};
const AimTime = ({p}: {p: Session}) => <Text style={styles.aimTime}>{useMarker(p, m => fmt(m ? m.t : 0))}</Text>;
const Aim = React.memo(function Aim({p, x, pics, hint, width}: {p: Session; x: Animated.Value; pics: Session['s']['pics']; hint: Session['s']['hint']; width: number}) {
  const w = pics ? thumbOuterWidth(THUMB_W) : TIME_W;
  return (
    // (over the marker, and never past the ends of the line)
    <Animated.View style={[styles.aim, {width: w, transform: [{translateX: along(x, 0, width - w, w / 2 / width, 1 - w / 2 / width)}]}]}>
      {pics ? <Picture p={p} pics={pics} /> : null}
      <View style={styles.aimWords}>
        <AimTime p={p} />
        {hint ? <Text style={styles.aimBy}>{`${hint.dir < 0 ? '−' : '+'}${hint.label}`}</Text> : null}
      </View>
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
  return <Text style={styles.left}>{useMarker(p, m => (duration ? `−${fmt(duration - (m ? m.t : seekPreview ?? current))}` : ''))}</Text>;
};

export default function Bar({p, hidden, trackRef}: {p: Session; hidden: boolean; trackRef: React.Ref<unknown>}) {
  const s = p.s;
  const {width: screenW} = useTvMetrics();
  const width = screenW - 2 * spacing.pageX;
  const x = useSun(p);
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
  const {next, marks, duration} = s;
  const aims = useMarker(p, m => !!m?.thumb);
  const leadsTo = (id: string | undefined) => (on: boolean) => {
    inRow(on);
    if (id) p.restsOn(id, on);
  };
  return (
    // (two views: a plain opacity in place of the animated one never reaches the screen. Never collapsed:
    // a view that comes and goes with the opacity moves its children, and the focus with them.)
    <View collapsable={false} style={[styles.bar, hidden && styles.gone]} pointerEvents="box-none">
      <Animated.View style={[styles.bar, {opacity: come}]} pointerEvents="box-none">
        <View style={styles.shade} />
        <View style={styles.over}>
          {aims ? <Aim p={p} x={x} pics={s.pics} hint={s.hint} width={width} /> : <Names p={p} />}
        </View>
        <TVFocusGuideView trapFocusLeft trapFocusRight style={styles.track}>
          <Focusable
            ref={trackRef as never}
            uiId="player.scrub"
            noScale
            ring="none"
            hasTVPreferredFocus={!hidden} // (not from the panel that lies over it)
            accessibilityLabel={`${nameOf(p)}, ${s.paused ? 'paused' : 'playing'}`}
            onFocusChange={onTrack}
            onPress={p.scrubOk}
            style={styles.reach}
            focusOverlay={<Track p={p} x={x} width={width} duration={duration} marks={marks} on />}>
            <Track p={p} x={x} width={width} duration={duration} marks={marks} />
          </Focusable>
        </TVFocusGuideView>
        <TVFocusGuideView autoFocus trapFocusLeft trapFocusRight style={styles.row}>
          {hasEpisodes(p) ? <Btn small uiId="player.episodes.open" icon="series" label="Episodes" onFocusChange={leadsTo(s.item!.showId)} onPress={() => p.open('episodes')} /> : null}
          {next ? <Btn small uiId="player.next" icon="skip" label="Next episode" onFocusChange={leadsTo(next.kind === 'library' ? next.id : undefined)} onPress={() => p.goNext(next, false)} /> : null}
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
