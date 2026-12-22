// Help me choose: one title on the whole screen, one honest line that says why, when it would end, and
// two answers: Play, or "Not this". The one before it is a press away.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Animated, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Ends from '../components/Ends';
import {GAP, HeroPicture, Name, styles as hero} from '../components/HomeHero';
import Icon from '../components/Icon';
import NavRail from '../components/NavRail';
import Skeleton from '../components/Skeleton';
import {Empty, ErrorState} from '../components/States';
import Words from '../components/Words';
import {api, DiscoverMeta, HeroItem} from '../api';
import {useApp} from '../AppContext';
import {Choice, choiceKey, heaps, Kind, nextChoice, TRENDING} from '../choose';
import {imdbOf} from '../leadWords';
import {useMe} from '../navSection';
import {RootStackParamList} from '../navigation';
import {canNavigate} from '../navLock';
import {openPeek} from '../overlay';
import {warmItem} from '../prefetch';
import {registerProfileCache} from '../profileScope';
import theme, {EASE, useTvMetrics} from '../theme';
import {track} from '../usage';
import {useRouteShown} from '../useRouteShown';
import {lengthWords} from '../when';

const {colors, spacing, motion} = theme;
const KINDS: {id: Kind; label: string}[] = [
  {id: '', label: 'Anything'},
  {id: 'movie', label: 'A film'},
  {id: 'show', label: 'A show'},
];

// back from a title, the same one is there
let last: {profileId: string; kind: Kind; past: Choice[]; seen: Set<string>} | null = null;
registerProfileCache('Pick', () => {
  last = null;
});
const minutes = (v: unknown) => {
  const s = String(v || '');
  const h = /(\d+)\s*h/i.exec(s);
  const m = /(\d+)\s*m/i.exec(s);
  return h || m ? (h ? +h[1] * 60 : 0) + (m ? +m[1] : 0) : parseInt(s, 10) || 0;
};

export default function Pick({navigation}: NativeStackScreenProps<RootStackParamList, 'Pick'>) {
  const {profileId} = useApp();
  const kid = !!useMe(profileId)?.kids;
  const {heroH, height, safeBottom} = useTvMetrics();
  const back = last && last.profileId === profileId ? last : null;
  const seen = useRef(back ? back.seen : new Set<string>());
  const [kind, setKind] = useState<Kind>(back ? back.kind : '');
  const [past, setPast] = useState<Choice[]>(back ? back.past : []); // (the one on screen is the last)
  const [facts, setFacts] = useState<Record<string, DiscoverMeta | HeroItem | null>>({});
  const [state, setState] = useState<'' | 'failed' | 'none'>('');
  const all = useRef<Choice[][] | null>(null);
  const now = past[past.length - 1] || null;
  useRouteShown(!!now);
  useEffect(() => {
    if (profileId && past.length) last = {profileId, kind, past, seen: seen.current};
  }, [profileId, kind, past]);

  const step = useCallback((k: Kind, from: Choice | null) => {
    const c = all.current && nextChoice(all.current, seen.current, k, from);
    if (!c) return setState('none');
    setState('');
    setPast(p => [...p.slice(-20), c]);
  }, []);
  const load = useCallback(async () => {
    setState('');
    try {
      const found = heaps((await api.home(profileId)).rows || []);
      if (found.flat().length < 3) {
        const {items} = await api.catalog({type: 'movie', category: 'trending', page: 0});
        found[2].push(...items.map(it => ({it, why: TRENDING})));
      }
      all.current = found;
      if (!last || last.profileId !== profileId) step('', null);
    } catch {
      setState('failed');
    }
  }, [profileId, step]);
  useEffect(() => {
    load();
  }, [load]);

  // what the catalogue says about it: its story and how long it is
  const key = now ? choiceKey(now.it) : '';
  const it = now?.it;
  useEffect(() => {
    if (!it || key in facts) return;
    let on = true;
    const imdb = imdbOf(it);
    (imdb ? api.discoverMeta(it.type === 'show' ? 'series' : 'movie', imdb) : api.item(it.inLibrary || it.id, profileId || undefined)).then(
      m => on && setFacts(f => ({...f, [key]: m as DiscoverMeta})),
      () => {},
    );
    warmItem(it);
    return () => {
      on = false;
    };
  }, [it, key, facts, profileId]);

  const fade = useRef(new Animated.Value(1)).current;
  const shown = useRef(key);
  useEffect(() => {
    if (shown.current === key) return;
    shown.current = key;
    fade.setValue(0);
    Animated.timing(fade, {toValue: 1, duration: motion.med, easing: EASE, useNativeDriver: true, isInteraction: false}).start();
  }, [key, fade]);

  if (state && !now) {
    return (
      <View style={styles.middle}>
        {state === 'failed' ? (
          <ErrorState message="Aurora is out of reach" detail="The server may be starting again. Give it a moment." onAction={load} />
        ) : (
          <Empty message="Nothing to suggest yet" detail="Watch or rate a few titles, and suggestions follow." actionLabel="Go to Home" onAction={() => navigation.navigate('Home')} />
        )}
        <NavRail active="ai" />
      </View>
    );
  }
  const m = facts[key];
  const show = it?.type === 'show';
  const score = it?.rating || m?.rating;
  const long = show ? 0 : it?.duration || minutes((m as DiscoverMeta | undefined)?.runtime) * 60;
  const seasons = show ? ((m as DiscoverMeta | undefined)?.seasons || []).filter(s => Number(s.number) > 0).length : 0;
  const lines = [it?.year ? String(it.year) : null, show ? (seasons ? `${seasons} season${seasons === 1 ? '' : 's'}` : 'Show') : long ? lengthWords(long) : null].filter(Boolean) as string[];
  const story = it?.synopsis || m?.synopsis;
  const before = past[past.length - 2];
  const go = (save: boolean) => it && canNavigate(navigation as never) && navigation.push('Detail', {item: it, save});

  return (
    <View style={styles.root}>
      {it ? <HeroPicture item={it} share={0} /> : null}
      <View style={[hero.words, {height: heroH + GAP + 26}]}>
        {now && it ? (
          <Animated.View style={{opacity: fade}}>
            <Name name={it.title} imdb={imdbOf(it)} />
            <View style={styles.facts}>
              {score ? (
                <View style={styles.score}>
                  <Icon name="star" size={15} color={colors.star} />
                  <Text style={styles.fact}>{Number(score).toFixed(1)}</Text>
                </View>
              ) : null}
              {lines.map(f => (
                <Text key={f} style={styles.fact}>
                  {f}
                </Text>
              ))}
              {long ? <Ends seconds={long} style={styles.fact} /> : null}
            </View>
            {now.why ? (
              <Text style={styles.why} numberOfLines={1}>
                {now.why}
              </Text>
            ) : null}
            <Text style={styles.story} numberOfLines={2}>
              {story || ''}
            </Text>
          </Animated.View>
        ) : (
          <Skeleton width={300} height={86} />
        )}
        <TVFocusGuideView autoFocus style={hero.actions}>
          <Btn
            uiId="choose.play"
            primary
            icon="play"
            label="Play"
            dim={!now}
            hasTVPreferredFocus
            edgeLeft
            onPress={() => {
              track('feat', {f: 'choose_play'});
              go(true);
            }}
          />
          <Btn
            uiId="choose.again"
            label="Not this"
            onPress={() => {
              if (!all.current) return;
              track('feat', {f: 'choose_next'});
              step(kind, now);
            }}
          />
          <Btn uiId="choose.open" label="Details" onPress={() => go(false)} />
          <Btn uiId="choose.more" label="" icon="more" onPress={() => it && openPeek(it)} />
        </TVFocusGuideView>
      </View>
      <View style={[styles.foot, {height: height - heroH - GAP - 26 - safeBottom}]}>
        <Words
          uiId="choose.kind"
          inset={spacing.contentLeft}
          words={KINDS}
          on={kind}
          onPick={id => {
            const k = id as Kind;
            setKind(k);
            if (k && it?.type !== k) step(k, now);
          }}
        />
        {state === 'none' ? <Text style={[styles.fact, styles.none]}>{kind === 'show' ? 'No show to suggest right now' : 'No film to suggest right now'}</Text> : null}
        <TVFocusGuideView autoFocus style={styles.quiet}>
          {before ? <Btn uiId="choose.back" icon="back" label={`Back to ${before.it.title.length > 30 ? `${before.it.title.slice(0, 29)}\u2026` : before.it.title}`} edgeLeft onPress={() => setPast(p => p.slice(0, -1))} /> : null}
          {kid ? null : <Btn uiId="choose.together" icon="people" label="Choose with others" edgeLeft={!before} onPress={() => navigation.push('GroupPick')} />}
        </TVFocusGuideView>
      </View>
      <NavRail active="ai" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  middle: {flex: 1, justifyContent: 'center', paddingBottom: 46},
  facts: {flexDirection: 'row', alignItems: 'center', gap: 16, height: 22, marginTop: 8},
  score: {flexDirection: 'row', alignItems: 'center', gap: 5},
  fact: {color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '600'},
  why: {color: colors.text, fontSize: 17, lineHeight: 23, fontWeight: '600', marginTop: 8, maxWidth: 560},
  story: {color: colors.textDim, fontSize: 17, lineHeight: 23, maxWidth: 560, minHeight: 46, marginTop: 4},
  foot: {justifyContent: 'center', gap: 12},
  none: {paddingLeft: spacing.contentLeft},
  quiet: {flexDirection: 'row', gap: 10, paddingLeft: spacing.contentLeft},
});
