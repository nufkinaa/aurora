// The pad: a swipe is an arrow, and a long one keeps stepping; a press at an edge is that arrow, in the
// middle OK. Under it Back and Home.
import React, {useMemo, useRef} from 'react';
import {PanResponder, StyleSheet, Text, View, ViewStyle} from 'react-native';
import {colors, edge, type} from '../theme';
import Btn from '../ui/Btn';
import Icon from '../ui/Icon';
import Tap from '../ui/Tap';
import {Dir, swipeDir} from './remoteRules';

const SAYS: Record<Dir, string> = {up: 'Up', down: 'Down', left: 'Left', right: 'Right'};
const TURN: Record<Dir, string> = {up: '180deg', down: '0deg', left: '90deg', right: '-90deg'};

export default function Pad({press, short}: {press: (key: string) => void; short: boolean}) {
  const to = useRef(press);
  to.current = press;
  const pan = useMemo(() => {
    let from = {x: 0, y: 0};
    let dir: Dir | null = null;
    return PanResponder.create({
      // (a press belongs to the zones; the pad takes it over once it has become a swipe)
      onMoveShouldSetPanResponderCapture: (_, g) => {
        dir = swipeDir(g.dx, g.dy, false);
        return !!dir;
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        from = {x: 0, y: 0};
        if (dir) to.current(dir);
      },
      onPanResponderMove: (_, g) => {
        const next = swipeDir(g.dx - from.x, g.dy - from.y, true);
        if (!next) return;
        from = {x: g.dx, y: g.dy};
        to.current(next);
      },
    });
  }, []);
  const arrow = (dir: Dir, style: ViewStyle) => (
    <Tap uiId="remote.dpad" hitSlop={0} accessibilityRole="button" accessibilityLabel={SAYS[dir]} onPress={() => press(dir)} style={[s.zone, style]}>
      <View style={{transform: [{rotate: TURN[dir]}]}}>
        <Icon name="chevronDown" size={30} color={colors.textFaint} />
      </View>
    </Tap>
  );
  return (
    <View style={[s.root, short && s.rootShort]}>
      <View style={[s.pad, short && s.padShort]} {...pan.panHandlers} testID="pad">
        {arrow('up', s.end)}
        <View style={s.row}>
          {arrow('left', s.end)}
          <Tap uiId="remote.dpad" hitSlop={0} accessibilityRole="button" accessibilityLabel="OK" onPress={() => press('ok')} style={s.ok}>
            <View style={s.round} pointerEvents="none">
              <Text style={[type.sheet, s.word]}>OK</Text>
            </View>
          </Tap>
          {arrow('right', s.end)}
        </View>
        {arrow('down', s.end)}
      </View>
      <View style={s.keys}>
        <Btn wide icon="back" label="Back" uiId="remote.back" onPress={() => press('back')} small={short} />
        <Btn wide icon="home" label="Home" uiId="remote.home" onPress={() => press('home')} small={short} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1, gap: 14, justifyContent: 'center'},
  rootShort: {gap: 8},
  pad: {flexGrow: 1, flexShrink: 1, minHeight: 220, borderRadius: 36, overflow: 'hidden', backgroundColor: colors.fill, ...edge},
  padShort: {minHeight: 130},
  row: {flex: 1.25, flexDirection: 'row'},
  zone: {alignItems: 'center', justifyContent: 'center'},
  end: {flex: 1},
  ok: {flex: 1.25, alignItems: 'center', justifyContent: 'center'},
  round: {height: '100%', aspectRatio: 1, maxWidth: '100%', borderRadius: 400, alignItems: 'center', justifyContent: 'center', experimental_backgroundImage: 'radial-gradient(closest-side, rgba(226,222,255,0.16), rgba(226,222,255,0.05) 72%, rgba(226,222,255,0))'},
  word: {fontSize: 19.8},
  keys: {flexDirection: 'row', gap: 12},
});
