// Help me choose: three films or shows, each with the one line that says why. "Three others" deals again.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import NavRail from '../components/NavRail';
import PageHead from '../components/Page';
import Pic from '../components/Pic';
import Skeleton from '../components/Skeleton';
import {ErrorState} from '../components/States';
import {api} from '../api';
import {useApp} from '../AppContext';
import {Choice, choiceKey, deal, factsOf, heaps, TRENDING} from '../choose';
import {useListClaim} from '../focus';
import {useMe} from '../navSection';
import {RootStackParamList} from '../navigation';
import {openPeek} from '../overlay';
import {registerProfileCache} from '../profileScope';
import theme from '../theme';
import {useRouteShown} from '../useRouteShown';

const {colors, fontSize, spacing} = theme;
const W = 176;

// back from a title, the same three are there
let last: {profileId: string; hand: Choice[]; seen: Set<string>} | null = null;
registerProfileCache('Pick', () => {
  last = null;
});

export default function Pick({navigation}: NativeStackScreenProps<RootStackParamList, 'Pick'>) {
  const {profileId} = useApp();
  const kid = !!useMe(profileId)?.kids;
  const back = last && last.profileId === profileId ? last : null;
  const seen = useRef(back ? back.seen : new Set<string>());
  const [hand, setHand] = useState<Choice[] | null>(back ? back.hand : null);
  const [all, setAll] = useState<Choice[][] | null>(null);
  const [failed, setFailed] = useState(false);
  useRouteShown(!!hand);
  const claim = useListClaim('choose', !!hand);

  const show = useCallback(
    (three: Choice[]) => {
      last = {profileId, hand: three, seen: seen.current};
      setHand(three);
    },
    [profileId],
  );
  const load = useCallback(async () => {
    setFailed(false);
    try {
      const found = heaps((await api.home(profileId)).rows || []);
      if (found.flat().length < 3) {
        const {items} = await api.catalog({type: 'movie', category: 'trending', page: 0});
        found[2].push(...items.map(it => ({it, why: TRENDING})));
      }
      setAll(found);
      if (!last || last.profileId !== profileId) show(deal(found, seen.current));
    } catch {
      setFailed(true);
    }
  }, [profileId, show]);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <View style={styles.root}>
      <NavRail active="ai" />
      <PageHead title="Help me choose" />
      {failed && !hand ? (
        <View style={styles.middle}>
          <ErrorState message="Aurora is out of reach" detail="The server may be starting again. Give it a moment." onAction={load} />
        </View>
      ) : (
        <>
          <TVFocusGuideView autoFocus style={styles.three}>
            {hand
              ? hand.map(({it, why}, i) => (
                  <View key={choiceKey(it)} style={styles.choice}>
                    <Pic uiId="choose.open" title={it.title} uri={it.cover || it.poster} width={W} edgeLeft={i === 0} focus={claim(i)} label={`${it.title}. ${why}`} onPress={() => navigation.push('Detail', {item: it})} onLongPress={() => openPeek(it)} />
                    <Text style={styles.name} numberOfLines={1}>
                      {it.title}
                    </Text>
                    <Text style={styles.facts} numberOfLines={1}>
                      {factsOf(it)}
                    </Text>
                    <Text style={styles.why} numberOfLines={2}>
                      {why}
                    </Text>
                  </View>
                ))
              : [0, 1, 2].map(i => (
                  <View key={i} style={styles.choice}>
                    <Skeleton width={W} height={W * 1.5} />
                  </View>
                ))}
          </TVFocusGuideView>
          {hand ? (
            <TVFocusGuideView autoFocus style={styles.foot}>
              {all ? <Btn uiId="choose.again" primary label="Three others" edgeLeft onPress={() => show(deal(all, seen.current))} /> : null}
              {kid ? null : <Btn uiId="choose.together" icon="people" label="Choose with others" edgeLeft={!all} onPress={() => navigation.push('GroupPick')} />}
            </TVFocusGuideView>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  middle: {flex: 1, justifyContent: 'center', paddingBottom: 46},
  three: {flexDirection: 'row', gap: 28, paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX, paddingTop: 12},
  choice: {flex: 1, minHeight: 367},
  name: {color: colors.text, fontSize: 19, lineHeight: 25, fontWeight: '700', letterSpacing: -0.2, marginTop: 12},
  facts: {color: colors.textDim, fontSize: 15, lineHeight: 20},
  why: {color: colors.text, fontSize: fontSize.body, lineHeight: 21, marginTop: 4},
  foot: {flexDirection: 'row', gap: 10, paddingLeft: spacing.contentLeft, marginTop: 14},
});
