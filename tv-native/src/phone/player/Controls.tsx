// The controls: the name at the top, play and the jumps under the thumbs, the line of the film and its
// tools at the foot. Always there, only faded, so the first touch is answered at once.
import React, {useEffect, useRef} from 'react';
import {Animated, Easing, StyleSheet, Text, View} from 'react-native';
import {whoIsThis} from '../../playback/parts/asks';
import {hasEpisodes, lineOf, nameOf} from '../../playback/parts/label';
import type {Session} from '../../playback/session';
import {isOpen} from '../../realtime';
import PlayOnTvSlot from '../remote/PlayOnTvSlot';
import {FIXED, motion, type} from '../theme';
import Tap from '../ui/Tap';
import {BIG, KEY, ON_FILM, Place, shade, SHADE_TOP, SUB_INK} from './look';
import {Key, Shown} from './pieces';
import {isSaved} from './saved';
import Scrubber from './Scrubber';
import type {PhoneShell} from './usePhoneShell';

const RING_AFTER_MS = 500;

/** Back and the name; `children`: what else may be done from up here. */
export const Heading = ({p, place, bare, children}: {p: Session; place: Place; /** only the way back */ bare?: boolean; children?: React.ReactNode}) => {
  const sub = lineOf(p);
  const side = place.side - 8;
  return (
    <View style={[s.top, {paddingTop: place.top, paddingLeft: side, paddingRight: side}]} pointerEvents="box-none">
      <Key icon="back" says="Back" uiId="player.back" onPress={() => (p.s.panel ? p.close() : p.leave())} />
      {bare ? null : (
        <>
          <View style={s.title} pointerEvents="none">
            <Text style={[s.name, ON_FILM]} numberOfLines={place.wide ? 1 : 2} accessibilityRole="header">
              {nameOf(p)}
            </Text>
            {sub ? (
              <Text style={[s.sub, ON_FILM, s.subInk]} numberOfLines={1}>
                {sub}
              </Text>
            ) : null}
          </View>
          {children}
        </>
      )}
    </View>
  );
};

const PartyKey = ({p}: {p: Session}) => {
  const here = p.s.party?.members.filter(m => !m.away).length || 1;
  return (
    <Key icon="people" uiId="player.party" says={`Watching together, ${here} here`} onPress={() => p.open('together')} style={s.party}>
      <Text style={[type.button, ON_FILM]} maxFontSizeMultiplier={FIXED}>
        {here}
      </Text>
    </Key>
  );
};

/** The film waits: round the middle, once it has lasted a moment. */
const Ring = () => {
  const a = useRef(new Animated.Value(0)).current;
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const spin = Animated.loop(Animated.timing(turn, {toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: true, isInteraction: false}));
    spin.start();
    Animated.timing(a, {toValue: 1, duration: motion.out, delay: RING_AFTER_MS, useNativeDriver: true}).start();
    return () => spin.stop();
  }, [a, turn]);
  return (
    <Animated.View pointerEvents="none" accessible accessibilityLabel="Loading" style={[s.ring, {opacity: a, transform: [{rotate: turn.interpolate({inputRange: [0, 1], outputRange: ['0deg', '360deg']})}]}]} />
  );
};

export default function Controls({p, shell, on, aside}: {p: Session; shell: PhoneShell; on: boolean; /** what a card takes of the width */ aside: number}) {
  const {paused, panel, buffering, item, next} = p.s;
  const {place, wide} = shell;
  // (a panel has the screen: only the way back stays)
  const deck = on && !panel;
  const dragged = p.s.seekPreview != null; // (then the picture of that second stands where the keys are)
  // five tools and "Who is this?" in one row, on the narrowest phone too; the same with and without it
  const saved = isSaved(p);
  const others = hasEpisodes(p) && !saved;
  const tools = 3 + (others ? 1 : 0) + (next ? 1 : 0);
  const box = Math.max(44, Math.min(KEY, Math.floor((place.width - 2 * place.side - 98 * Math.min(FIXED, place.fontScale)) / tools)));
  const jump = (dir: -1 | 1) => p.skip(dir);
  return (
    <>
      <Shown on={deck} style={StyleSheet.absoluteFill}>
        <View style={s.fill} pointerEvents="none">
          <View style={[s.fill, s.even]} />
          <View style={s.shadeTop} />
          <View style={[s.shadeFoot, {height: place.deck + 14}]} />
        </View>
      </Shown>

      {buffering ? (
        <View style={[s.middle, {right: panel && wide ? place.panel + place.side : aside}]} pointerEvents="none">
          <Ring />
        </View>
      ) : null}
      <View style={[s.middle, {right: aside}]} pointerEvents="box-none">
        <Shown on={deck && !dragged} style={[s.keys, {gap: Math.max(18, Math.min(56, place.width * 0.07))}]}>
          <Key icon="back10" box={BIG.jump} draw={BIG.jumpIcon} uiId="player.seek.back" says="Back 10 seconds" onPress={() => jump(-1)} />
          <Key icon={paused ? 'play' : 'pause'} box={BIG.play} draw={BIG.playIcon} uiId="player.playpause" says={paused ? 'Play' : 'Pause'} onPress={p.toggle} />
          <Key icon="forward10" box={BIG.jump} draw={BIG.jumpIcon} uiId="player.seek.fwd" says="Forward 10 seconds" onPress={() => jump(1)} />
        </Shown>
      </View>

      <Shown on={on} style={s.head}>
        <Heading p={p} place={place} bare={!!panel && place.wide}>
          {panel ? null : (
            <>
              {p.s.party ? <PartyKey p={p} /> : null}
              {p.s.party || saved ? null : <PlayOnTvSlot>{(send, says) => <Key icon="tv" uiId="phone.player.playontv" says={says} onPress={send} />}</PlayOnTvSlot>}
              <Key icon="lock" uiId="phone.player.lock" says="Lock the screen" onPress={() => shell.setLocked(true)} />
            </>
          )}
        </Heading>
      </Shown>

      <Shown on={deck} style={[s.foot, {left: place.side, right: place.side, bottom: place.foot}]}>
        <Scrubber p={p} drag={shell.drag} />
        <View style={s.tools} pointerEvents="box-none">
          {paused && item && (!saved || isOpen()) ? (
            <Tap uiId="player.xray" accessibilityRole="button" accessibilityLabel="Who is this?" onPress={() => whoIsThis(p)} style={s.who}>
              <Text style={[type.button, ON_FILM]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} maxFontSizeMultiplier={FIXED}>
                Who is this?
              </Text>
            </Tap>
          ) : null}
          <View style={s.fillRow} pointerEvents="none" />
          <Key icon="cc" box={box} uiId="player.subtitles.open" says="Subtitles and sound" onPress={() => p.open('sound')} />
          {others ? <Key icon="episodes" box={box} uiId="player.episodes.open" says="Episodes" onPress={() => p.open('episodes')} /> : null}
          {next ? <Key icon="next" box={box} uiId="player.next" says="Next episode" onPress={() => p.goNext(next, false)} /> : null}
          <Key icon="gear" box={box} uiId="player.settings.open" says="Settings" onPress={() => p.open('gear')} />
          <Key icon={wide ? 'fullscreenOff' : 'fullscreen'} box={box} uiId="phone.player.rotate" says={wide ? 'Leave full screen' : 'Full screen'} onPress={() => shell.turn(!wide)} />
        </View>
      </Shown>
    </>
  );
}

const s = StyleSheet.create({
  fill: {...StyleSheet.absoluteFill},
  even: {backgroundColor: shade.even},
  shadeTop: {position: 'absolute', top: 0, left: 0, right: 0, height: SHADE_TOP, experimental_backgroundImage: shade.top},
  shadeFoot: {position: 'absolute', bottom: 0, left: 0, right: 0, experimental_backgroundImage: shade.foot},
  head: {position: 'absolute', top: 0, left: 0, right: 0},
  top: {flexDirection: 'row', alignItems: 'flex-start', gap: 6},
  title: {flex: 1, minWidth: 0, minHeight: KEY, justifyContent: 'center'},
  name: {fontSize: 17.6, lineHeight: 23, fontWeight: '700', letterSpacing: -0.35},
  sub: {fontSize: 15.4, lineHeight: 21, fontWeight: '500'},
  subInk: {color: SUB_INK},
  party: {gap: 8, paddingHorizontal: 12},
  middle: {position: 'absolute', top: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center'},
  keys: {flexDirection: 'row', alignItems: 'center'},
  ring: {position: 'absolute', width: BIG.ring, height: BIG.ring, borderRadius: BIG.ring / 2, borderWidth: 3, borderColor: 'rgba(226,222,255,0.2)', borderTopColor: '#ffffff'},
  foot: {position: 'absolute'},
  tools: {flexDirection: 'row', alignItems: 'center', height: KEY, marginHorizontal: -12},
  who: {height: 46, paddingHorizontal: 12, borderRadius: 14, justifyContent: 'center', flexShrink: 1},
  fillRow: {flex: 1},
});
