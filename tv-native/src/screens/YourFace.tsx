// Your face: Aurora's own characters, each in its art. The one in focus looks at you, large; OK takes it, on every device.
import React, {useCallback, useImperativeHandle, useRef, useState} from 'react';
import {FlatList, StyleSheet, Text, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Face from '../components/Face';
import Focusable from '../components/Focusable';
import NavRail from '../components/NavRail';
import PageHead from '../components/Page';
import {useApp} from '../AppContext';
import {characterOf} from '../character';
import {Character, FACES} from '../faceList';
import {saveFace} from '../faceSave';
import {useMe} from '../navSection';
import {RootStackParamList} from '../navigation';
import {leavePage} from '../navLock';
import theme, {useTvMetrics} from '../theme';
import {showToast} from '../toast';
import {useRouteShown} from '../useRouteShown';

const {colors, fontSize, spacing} = theme;
const BIG = 196;
const SIZE = 84;
const RING = 4;
const COLS = 7;
const FADE = {start: 28, end: 40};

const Choice = React.memo(function Choice({f, first, edgeLeft, onSee, onTake}: {f: Character; first: boolean; edgeLeft: boolean; onSee: (f: Character) => void; onTake: (f: Character) => void}) {
  return (
    <Focusable uiId="settings.face.save" scaleTo={1.08} edgeLeft={edgeLeft} hasTVPreferredFocus={first} accessibilityLabel={`${f.says}, ${f.look}`} onFocusChange={on => on && onSee(f)} onPress={() => onTake(f)} style={styles.choice}>
      <Face name={f.says} emoji={f.id} color={f.colour} size={SIZE} />
    </Focusable>
  );
});

// The one in focus, large. By itself: a step of the remote draws this, and not the page and its list with it.
function Seen({first, ref}: {first: Character; ref: React.Ref<(f: Character) => void>}) {
  const [f, set] = useState(first);
  useImperativeHandle(ref, () => set, []);
  return (
    <View style={styles.side}>
      <Face name={f.says} emoji={f.id} color={f.colour} size={BIG} alive />
      <Text style={styles.says}>{f.says}</Text>
      <Text style={styles.look}>{f.look}</Text>
    </View>
  );
}

export default function YourFace({navigation}: NativeStackScreenProps<RootStackParamList, 'YourFace'>) {
  const {profileId} = useApp();
  const {safeBottom} = useTvMetrics();
  const me = useMe(profileId);
  const [offered] = useState(() => FACES.filter(f => !(f.grown && me?.kids)));
  // (theirs, when it is one of these: children mode does not offer all of them)
  const [start] = useState(() => offered.find(f => !me?.avatarImage && f === characterOf(me?.avatar)) || offered[0]);
  const seen = useRef<(f: Character) => void>(null);
  const see = useCallback((f: Character) => seen.current?.(f), []);
  useRouteShown(true);
  const take = useCallback(
    (f: Character) => {
      leavePage(navigation);
      saveFace(profileId, {avatar: f.id, color: f.colour}, !!me?.avatarImage).catch(() => showToast("Couldn't save that. Try again."));
    },
    [navigation, profileId, me?.avatarImage],
  );
  return (
    <View style={styles.root}>
      <NavRail active="settings" />
      <PageHead title="Your face" fact="The one you pick goes with you to every device." />
      <View style={styles.body}>
        <Seen first={start} ref={seen} />
        <FlatList
          data={offered}
          numColumns={COLS}
          keyExtractor={f => f.id}
          initialNumToRender={Math.max(4, Math.ceil(offered.indexOf(start) / COLS) + 1)}
          windowSize={5}
          fadingEdgeLength={FADE}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.grid, {paddingBottom: safeBottom + spacing.lg}]}
          renderItem={({item, index}) => <Choice f={item} first={item === start} edgeLeft={index % COLS === 0} onSee={see} onTake={take} />}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  body: {flex: 1, flexDirection: 'row', paddingLeft: spacing.contentLeft},
  side: {width: BIG + 46, alignItems: 'center', paddingRight: 46, paddingTop: 92},
  says: {color: colors.text, fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.4, marginTop: 16, textAlign: 'center'},
  look: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 22, marginTop: 1},
  grid: {paddingTop: spacing.lg, paddingHorizontal: 10},
  choice: {padding: RING, margin: 3, borderRadius: SIZE / 2 + RING + 3},
});
