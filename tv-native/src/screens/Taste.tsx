// "Tap a few you loved": twelve posters, and a press says "loved it"; a second press takes it back. Every
// press is saved at once, and Home learns from it. Somebody new meets this page once, before Home; later it
// is under Settings, Watching, with what was said before underneath.
import React, {useCallback, useEffect, useRef, useState} from 'react';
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
import {api} from '../api';
import {useApp} from '../AppContext';
import {useListClaim} from '../focus';
import {RootStackParamList} from '../navigation';
import {personNow, setPersonPref} from '../personSync';
import type {Verdict} from '../tasteSession';
import {dealTwelve, MANY, Said, saidKey} from '../tasteTwelve';
import theme, {useTvMetrics} from '../theme';
import {showToast} from '../toast';
import {useRouteShown} from '../useRouteShown';
import {useBack} from './door';

const {colors, fontSize, spacing} = theme;
const W = 132;
const SMALL = 96;
const GAP = 14;

// what a title was before this answer: taking the answer back puts it there again
type Answers = Map<string, {t: Said; was: Verdict | null}>;
const answers = (list: Said[]): Answers => new Map(list.map(t => [saidKey(t), {t, was: null}]));

const Poster = React.memo(function Poster({t, on, mark, width, focus, onPress}: {t: Said; on: boolean; mark: 'heart' | 'thumbDown'; width: number; focus?: boolean; onPress: (t: Said, mark: 'heart' | 'thumbDown') => void}) {
  const [box, onFocused] = useReveal();
  return (
    <RevealBox boxRef={box}>
      <Pic title={t.title} uri={t.poster || t.cover} width={width} focus={focus} label={on ? `${t.title}, chosen` : t.title} uiId="taste.love" onFocusChange={onFocused} onPress={() => onPress(t, mark)}>
        {on ? (
          <View style={styles.on}>
            <Icon name={mark} size={Math.round(width / 3)} color={colors.text} />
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

  const [twelve, setTwelve] = useState<Said[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [loves, setLoves] = useState<Answers>(new Map());
  const [nopes, setNopes] = useState<Answers>(new Map());
  const now = useRef({love: loves, nope: nopes});
  now.current = {love: loves, nope: nopes};
  // what stood there when the page opened: the two rows underneath
  const before = useRef<{loved: Said[]; not: Said[]}>({loved: [], not: []});
  const shown = useRef(new Set<string>());
  useRouteShown(!!twelve);
  const claim = useListClaim('twelve', !!twelve);

  const leave = useCallback(() => {
    if (!personNow()?.tasteAsked) setPersonPref('tasteAsked', true);
    if (first) navigation.replace('Home');
    else navigation.goBack();
  }, [first, navigation]);

  const load = useCallback(() => {
    setFailed(false);
    Promise.all([api.tasteDeck(profileId, MANY), api.taste(profileId)])
      .then(([deck, had]) => {
        for (const c of deck.cards) shown.current.add(c.imdbId);
        before.current = {loved: [...had.liked].reverse(), not: [...had.disliked].reverse()};
        setLoves(answers(had.liked));
        setNopes(answers(had.disliked));
        setTwelve(deck.cards);
      })
      // (somebody new is not kept from Home by a page that does not load)
      .catch(() => (first ? navigation.replace('Home') : setFailed(true)));
  }, [profileId, first, navigation]);
  useEffect(load, [load]);

  const press = useCallback(
    async (t: Said, mark: 'heart' | 'thumbDown') => {
      const verdict = mark === 'heart' ? 'love' : 'nope';
      const set = verdict === 'love' ? setLoves : setNopes;
      const key = saidKey(t);
      const had = now.current[verdict].get(key);
      const put = (row: {t: Said; was: Verdict | null} | undefined) =>
        set(cur => {
          const next = new Map(cur);
          if (row) next.set(key, row);
          else next.delete(key);
          return next;
        });
      put(had ? undefined : {t, was: null});
      try {
        if (!t.imdbId) {
          const rest = [...now.current.love.values()].map(x => x.t).filter(x => saidKey(x) !== key);
          await api.setTaste(profileId, had ? rest : [...rest, t]);
          return;
        }
        const r = await api.tasteAnswer(profileId, {imdbId: t.imdbId, id: t.id, title: t.title, verdict: had ? had.was : verdict});
        if (!had && r.was && r.was !== verdict && now.current[verdict].has(key)) put({t, was: r.was});
      } catch {
        put(had);
        showToast("That wasn't saved. Try again.");
      }
    },
    [profileId],
  );

  const [asking, setAsking] = useState(false);
  const others = async () => {
    setAsking(true);
    try {
      const r = await api.tasteDeck(profileId, MANY, [...shown.current].slice(-120));
      if (r.cards.length) {
        for (const c of r.cards) shown.current.add(c.imdbId);
        setTwelve(cur => dealTwelve(cur || [], r.cards as Said[], t => now.current.love.has(saidKey(t))));
      } else showToast('That was all of them.');
    } catch {
      showToast("Can't reach Aurora. Try again.");
    }
    setAsking(false);
  };

  // ---- or a title they have in mind
  const [looking, setLooking] = useState(false);
  const looked = useRef(false); // (focus goes back to the button)
  const [words, setWords] = useState('');
  const [hits, setHits] = useState<Said[] | null>(null);
  useEffect(() => {
    const q = words.trim();
    if (!q) return setHits(null);
    let live = true;
    const t = setTimeout(() => {
      api
        .searchAll(q, {wait: true, profileId})
        .then(r => (r.results || []).filter(x => x.imdbId).slice(0, MANY), () => [])
        .then(found => live && setHits(found as Said[]));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [words, profileId]);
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
        <ErrorState message="Can't reach Aurora" detail="The server may be starting again. Give it a moment." edgeLeft={false} onAction={load} />
      </View>
    );
  }
  const list = looking && hits ? hits : twelve;
  const n = loves.size;
  const said = n !== before.current.loved.length;
  return (
    <ScrollView ref={scroll} {...keep.scrollProps} showsVerticalScrollIndicator={false} contentContainerStyle={{paddingBottom: safeBottom + spacing.md}}>
      <KeepInViewProvider value={keep.reveal}>
        {looking ? (
          <View style={styles.look}>
            <Field value={words} onChangeText={setWords} placeholder="A film or show you loved" returnKeyType="search" autoCorrect={false} style={styles.field} />
            <Btn label="Back" onPress={endLooking} />
          </View>
        ) : (
          <TVFocusGuideView autoFocus>
            <PageHead rail={false} title="Tap a few you loved" fact={n ? `${n} loved` : 'Home learns from them.'}>
              <Btn uiId="taste.search" icon="find" label="Look for one" hasTVPreferredFocus={looked.current} onPress={() => setLooking(true)} />
              <Btn uiId="taste.more" label="Show me others" busy={asking} onPress={others} />
              <Btn uiId="taste.done" primary={!first || said} label={first && !said ? 'Skip' : 'Done'} onPress={leave} />
            </PageHead>
          </TVFocusGuideView>
        )}
        <TVFocusGuideView autoFocus style={styles.grid}>
          {list
            ? list.map((t, i) => <Poster key={saidKey(t)} t={t} on={loves.has(saidKey(t))} mark="heart" width={W} focus={claim(i)} onPress={press} />)
            : Array.from({length: MANY}, (_, i) => <Skeleton key={i} width={W} height={W * 1.5} />)}
        </TVFocusGuideView>
        {looking && hits && !hits.length ? <Text style={styles.none}>{`Nothing called “${words.trim()}”.`}</Text> : null}
        {looking ? null : (
          <>
            <Before title="You loved" list={before.current.loved} said={loves} mark="heart" onPress={press} />
            <Before title="Not for you" list={before.current.not} said={nopes} mark="thumbDown" onPress={press} />
          </>
        )}
      </KeepInViewProvider>
    </ScrollView>
  );
}

// What was said another time, newest first: a press takes it back, another puts it back.
function Before({title, list, said, mark, onPress}: {title: string; list: Said[]; said: Answers; mark: 'heart' | 'thumbDown'; onPress: (t: Said, mark: 'heart' | 'thumbDown') => void}) {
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
  on: {flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: theme.radius.m, backgroundColor: 'rgba(88,70,190,0.72)'},
  none: {position: 'absolute', left: spacing.pageX, top: 100, color: colors.textDim, fontSize: fontSize.body, lineHeight: 22},
  rowTitle: {color: colors.text, fontSize: fontSize.row, lineHeight: 26, fontWeight: '700', marginTop: spacing.lg, marginLeft: spacing.pageX},
  row: {gap: GAP, paddingHorizontal: spacing.pageX, paddingTop: spacing.md, paddingBottom: 28},
});
