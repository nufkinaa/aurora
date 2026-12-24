// Your face: Aurora's own characters, each in its art, and over them the moods they are sorted by. The one in
// focus looks at you, large; OK takes it, on every device.
import React, {useCallback, useImperativeHandle, useMemo, useRef, useState} from 'react';
import {FlatList, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Face from '../components/Face';
import Focusable from '../components/Focusable';
import NavRail from '../components/NavRail';
import PageHead from '../components/Page';
import Words from '../components/Words';
import {useApp} from '../AppContext';
import {characterOf} from '../character';
import type {Character} from '../faceList';
import {inMood, landing, moodsOf, offeredTo} from '../faceMoods';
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
const ROWS = 5; // (on the first screen, the last one cut off)
const FADE = {start: 28, end: 40};

type ChoiceProps = {f: Character; mine: boolean; claim: boolean; edgeLeft: boolean; onSee: (f: Character) => void; onTake: (f: Character) => void; ref?: React.Ref<View>};
const Choice = React.memo(function Choice({f, mine, claim, edgeLeft, onSee, onTake, ref}: ChoiceProps) {
  return (
    <Focusable
      ref={ref}
      uiId="settings.face.save"
      scaleTo={1.08}
      edgeLeft={edgeLeft}
      hasTVPreferredFocus={claim}
      accessibilityLabel={`${f.says}, ${f.look}${mine ? ', chosen' : ''}`}
      onFocusChange={on => on && onSee(f)}
      onPress={() => onTake(f)}
      style={[styles.choice, mine && styles.mine]}>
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
  const [offered] = useState(() => offeredTo(!!me?.kids));
  // (theirs, when it is one of these: children mode does not offer all of them)
  const [mine] = useState(() => offered.find(f => !me?.avatarImage && f === characterOf(me?.avatar)) || null);
  const words = useMemo(() => moodsOf(offered).map(m => ({id: m.id, label: m.says})), [offered]);
  // The page opens on all of them, at their own. Who picks a word stays on it.
  const [{mood, picked}, setMood] = useState({mood: '', picked: false});
  const faces = useMemo(() => inMood(offered, mood), [offered, mood]);
  const first = picked ? landing(faces, mine, COLS * (ROWS - 2)) : mine || offered[0];
  const seen = useRef<(f: Character) => void>(null);
  // Where DOWN from the words leads: to `first`, and to where the focus was once it has been among these faces.
  const [door, setDoor] = useState<View | null>(null);
  const [been, setBeen] = useState(true);
  const comesTo = useMemo(() => (door && !been ? [door as never] : []), [door, been]);
  const see = useCallback((f: Character) => {
    seen.current?.(f);
    setBeen(true);
  }, []);
  const pick = (id: string) => {
    setMood({mood: id, picked: true});
    setBeen(false);
    seen.current?.(landing(inMood(offered, id), mine, COLS * (ROWS - 2)));
  };
  useRouteShown(true);
  const take = useCallback(
    (f: Character) => {
      leavePage(navigation);
      saveFace(profileId, {avatar: f.id, color: f.colour}, !!me?.avatarImage).catch(() => showToast("Couldn't save that. Try again."));
    },
    [navigation, profileId, me?.avatarImage],
  );
  // (the same one until another word is picked: a step of the remote draws none of it. Another list then, from its start)
  const list = useMemo(
    () => (
      <FlatList
        key={mood}
        data={faces}
        numColumns={COLS}
        keyExtractor={f => f.id}
        initialNumToRender={Math.max(ROWS, Math.ceil(faces.indexOf(first) / COLS) + 1)}
        windowSize={5}
        fadingEdgeLength={FADE}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.grid, {paddingBottom: safeBottom + spacing.lg}]}
        renderItem={({item, index}) => (
          <Choice ref={item === first ? setDoor : undefined} f={item} mine={item === mine} claim={!picked && item === first} edgeLeft={index % COLS === 0} onSee={see} onTake={take} />
        )}
      />
    ),
    [mood, faces, first, mine, picked, safeBottom, see, take],
  );
  return (
    <View style={styles.root}>
      <NavRail active="settings" />
      <PageHead title="Your face" fact="The one you pick goes with you to every device." />
      <Words uiId="settings.face.mood" words={words} on={mood} onPick={pick} inset={spacing.contentLeft} />
      <View style={styles.body}>
        <Seen first={first} ref={seen} />
        <TVFocusGuideView autoFocus destinations={comesTo} style={styles.faces}>
          {list}
        </TVFocusGuideView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  body: {flex: 1, flexDirection: 'row', paddingLeft: spacing.contentLeft},
  side: {width: BIG + 46, alignItems: 'center', paddingRight: 46, paddingTop: 66},
  says: {color: colors.text, fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.4, marginTop: 16, textAlign: 'center'},
  look: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 22, marginTop: 1},
  faces: {flex: 1},
  grid: {paddingTop: 12, paddingHorizontal: 10},
  choice: {padding: RING, margin: 3, borderRadius: SIZE / 2 + RING + 3},
  mine: {borderColor: 'rgba(244,243,250,0.5)'}, // (the ring of the focus is white, and lies over it)
});
