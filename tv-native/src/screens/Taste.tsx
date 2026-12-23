// "Pick a few you loved": twelve posters, and a press says "loved it"; a second press takes it back. Every
// press is saved at once, and Home learns from it. Somebody new meets this page once, before Home; later it
// is under Settings, Watching, with what was said before underneath.
import React, {useCallback, useRef, useState} from 'react';
import {FlatList, ScrollView, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Field from '../components/Field';
import Icon from '../components/Icon';
import {KeepInViewProvider, RevealBox, useKeepInView, useReveal} from '../components/KeepInView';
import PageHead from '../components/Page';
import Pic from '../components/Pic';
import Skeleton from '../components/Skeleton';
import {ErrorState} from '../components/States';
import {useApp} from '../AppContext';
import {useListClaim} from '../focus';
import {RootStackParamList} from '../navigation';
import {MANY, Said, saidKey} from '../tasteTwelve';
import theme, {useTvMetrics} from '../theme';
import {useRouteShown} from '../useRouteShown';
import {Answers, askedNow, Mark, useTwelve} from '../useTwelve';
import {useBack} from './door';

const {colors, fontSize, spacing} = theme;
const W = 132;
const SMALL = 96;
const GAP = 14;

const Poster = React.memo(function Poster({t, on, mark, width, focus, onPress}: {t: Said; on: boolean; mark: Mark; width: number; focus?: boolean; onPress: (t: Said, mark: Mark) => void}) {
  const [box, onFocused] = useReveal();
  return (
    <RevealBox boxRef={box}>
      <Pic title={t.title} uri={t.poster || t.cover} width={width} focus={focus} label={on ? `${t.title}, chosen` : t.title} uiId="taste.love" onFocusChange={onFocused} onPress={() => onPress(t, mark)}>
        {on ? (
          <View style={styles.on}>
            <Icon name={mark === 'love' ? 'heart' : 'thumbDown'} size={Math.round(width / 3)} color={colors.text} />
          </View>
        ) : null}
      </Pic>
    </RevealBox>
  );
});

export default function Taste({navigation, route}: NativeStackScreenProps<RootStackParamList, 'Taste'>) {
  const {profileId} = useApp();
  const first = !!route.params?.first;
  const {safeBottom} = useTvMetrics();

  const leave = useCallback(() => {
    if (!navigation.isFocused()) return; // (OK twice, see navLock.ts)
    askedNow();
    if (first) navigation.replace('Home');
    else navigation.goBack();
  }, [first, navigation]);
  const {twelve, failed, load, loves, nopes, before, said, press, asking, others, words, setWords, hits} = useTwelve(profileId, first ? () => navigation.replace('Home') : undefined);
  useRouteShown(!!twelve);
  const claim = useListClaim('twelve', !!twelve);

  // ---- or a title they have in mind
  const [looking, setLooking] = useState(false);
  const looked = useRef(false); // (focus goes back to the button)
  const endLooking = () => {
    looked.current = true;
    setLooking(false);
    setWords('');
  };
  useBack(looking ? endLooking : first ? leave : null);

  const scroll = useRef<ScrollView>(null);
  const keep = useKeepInView(scroll, 100);

  if (failed) {
    return (
      <View style={styles.middle}>
        <ErrorState message="Can't reach Aurora" detail="Check your connection, or give it a moment." edgeLeft={false} onAction={load} />
      </View>
    );
  }
  const list = looking && hits ? hits.list : twelve;
  const n = loves.size;
  return (
    <ScrollView ref={scroll} {...keep.scrollProps} showsVerticalScrollIndicator={false} contentContainerStyle={{paddingBottom: safeBottom + spacing.md}}>
      <KeepInViewProvider value={keep.reveal}>
        {looking ? (
          <View style={styles.look}>
            <Field value={words} onChangeText={setWords} placeholder="A movie or show you loved" returnKeyType="search" autoCorrect={false} style={styles.field} />
            <Btn label="Back" onPress={endLooking} />
          </View>
        ) : (
          <TVFocusGuideView autoFocus>
            <PageHead rail={false} title="Pick a few you loved" fact={n ? `${n} loved` : 'Home learns from them.'}>
              <Btn uiId="taste.search" icon="find" label="Look for one" hasTVPreferredFocus={looked.current} onPress={() => setLooking(true)} />
              <Btn uiId="taste.more" label="Show me others" busy={asking} onPress={others} />
              <Btn uiId="taste.done" primary={!first || said} label={first && !said ? 'Skip' : 'Done'} onPress={leave} />
            </PageHead>
          </TVFocusGuideView>
        )}
        <TVFocusGuideView autoFocus style={styles.grid}>
          {list
            ? list.map((t, i) => <Poster key={saidKey(t)} t={t} on={loves.has(saidKey(t))} mark="love" width={W} focus={!looking && claim(i)} onPress={press} />)
            : Array.from({length: MANY}, (_, i) => <Skeleton key={i} width={W} height={W * 1.5} />)}
        </TVFocusGuideView>
        {looking && hits && !hits.list.length ? <Text style={styles.none}>{`Nothing called “${hits.of}”.`}</Text> : null}
        {looking ? null : (
          <>
            <Before title="You loved" list={before.loved} said={loves} mark="love" onPress={press} />
            <Before title="Not for you" list={before.not} said={nopes} mark="nope" onPress={press} />
          </>
        )}
      </KeepInViewProvider>
    </ScrollView>
  );
}

// What was said another time, newest first: a press takes it back, another puts it back.
function Before({title, list, said, mark, onPress}: {title: string; list: Said[]; said: Answers; mark: Mark; onPress: (t: Said, mark: Mark) => void}) {
  if (!list.length) return null;
  return (
    <TVFocusGuideView autoFocus>
      <Text style={styles.rowTitle}>{title}</Text>
      <FlatList
        horizontal
        data={list}
        extraData={said}
        keyExtractor={saidKey}
        showsHorizontalScrollIndicator={false}
        initialNumToRender={9}
        windowSize={3}
        contentContainerStyle={styles.row}
        renderItem={({item: t}) => <Poster t={t} on={said.has(saidKey(t))} mark={mark} width={SMALL} onPress={onPress} />}
      />
    </TVFocusGuideView>
  );
}

const styles = StyleSheet.create({
  middle: {flex: 1, justifyContent: 'center'},
  look: {flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46, marginTop: spacing.pageY, paddingHorizontal: spacing.pageX},
  field: {width: 460},
  // (the first row's rise and shadow keep clear of the head; both rows stand on the screen)
  grid: {flexDirection: 'row', flexWrap: 'wrap', gap: GAP, paddingHorizontal: spacing.pageX, paddingTop: 20, minHeight: 20 + 2 * W * 1.5 + GAP},
  on: {flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: theme.radius.m, backgroundColor: colors.chosen},
  none: {position: 'absolute', left: spacing.pageX, top: 100, color: colors.textDim, fontSize: fontSize.body, lineHeight: 22},
  rowTitle: {color: colors.text, fontSize: fontSize.row, lineHeight: 26, fontWeight: '700', marginTop: spacing.lg, marginLeft: spacing.pageX},
  row: {gap: GAP, paddingHorizontal: spacing.pageX, paddingTop: spacing.md, paddingBottom: 28},
});
