// "Pick a few you loved": twelve posters, and a tap says "loved it"; a second one takes it back. Every tap is
// saved at once (useTwelve.ts, shared with the TV), and Home learns from it. Somebody new meets this page once,
// before Home; later it is under Settings, with what was said before underneath.
import React, {useCallback, useEffect, useRef} from 'react';
import {Animated, BackHandler, FlatList, ScrollView, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useApp} from '../../AppContext';
import {useCalm} from '../../play/anim';
import {MANY, Said, saidKey} from '../../tasteTwelve';
import {Answers, askedNow, Mark, useTwelve} from '../../useTwelve';
import {useRouteShown} from '../../useRouteShown';
import {phoneNative} from '../native';
import type {PhoneStackParamList} from '../navigation';
import Bone from '../ui/Bone';
import Btn from '../ui/Btn';
import {useDockHeight} from '../ui/Dock';
import Empty from '../ui/Empty';
import Field from '../ui/Field';
import {gridOf} from '../ui/Grid';
import Head from '../ui/Head';
import Icon from '../ui/Icon';
import Pic from '../ui/Pic';
import Tap from '../ui/Tap';
import Top, {useTop} from '../ui/Top';
import {useSides} from '../ui/sides';
import {colors, radius, size, space, type} from '../theme';

const SMALL = 92;
const FOOT = size.button + 14 + 14;

export default function Taste({navigation, route}: NativeStackScreenProps<PhoneStackParamList, 'Taste'>) {
  const {profileId} = useApp();
  const first = !!route.params?.first;
  const bar = useTop();
  const dock = useDockHeight();
  const insets = useSafeAreaInsets();
  const {width, height} = useWindowDimensions();
  const flat = width > height; // (on its side there is no height to spare)
  const {cols, gap, card} = gridOf(useSides().width);
  const list = useRef<ScrollView>(null);
  const home = useCallback(() => navigation.replace('Home'), [navigation]);
  const t = useTwelve(profileId!, first ? home : undefined);
  useRouteShown(!!t.twelve || !!t.failed);

  const leave = useCallback(() => {
    askedNow();
    if (first) home();
    else navigation.goBack();
  }, [first, home, navigation]);
  useEffect(() => {
    if (!first) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      leave();
      return true;
    });
    return () => back.remove();
  }, [first, leave]);
  const others = async () => {
    await t.others();
    list.current?.scrollTo({y: 0, animated: true});
  };

  if (t.failed) {
    return (
      <View style={s.fill}>
        <Empty title="Can't reach Aurora" text="Check your connection, or give it a moment." action={{label: 'Try again', onPress: t.load}} style={s.middle} />
        <Top />
      </View>
    );
  }
  const looking = !!t.hits;
  const twelve = t.hits ? t.hits.list : t.twelve;
  const under = first ? insets.bottom : dock;
  const field = (
    <Field
      icon="search"
      value={t.words}
      onChangeText={t.setWords}
      onClear={() => t.setWords('')}
      placeholder="Or look for one"
      accessibilityLabel="Look for a title"
      autoCorrect={false}
      returnKeyType="search"
      style={flat ? s.fieldFlat : s.field}
    />
  );
  return (
    <View style={s.fill}>
      <ScrollView
        ref={list}
        onScroll={bar.onScroll}
        scrollEventThrottle={32}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{paddingBottom: under + FOOT + 12}}>
        <Head title="Pick a few you loved" sub="Home learns from them." right={flat ? field : null}>
          {flat ? null : field}
        </Head>
        <View style={[s.grid, {columnGap: gap.across, rowGap: gap.across, minHeight: looking ? card * 1.5 : 0}]}>
          {twelve
            ? twelve.map(x => <Poster key={saidKey(x)} t={x} on={t.loves.has(saidKey(x))} mark="love" width={card} onPress={t.press} />)
            : Array.from({length: Math.max(MANY, cols * 2)}, (_, i) => <Bone key={i} w={card} h={Math.round(card * 1.5)} />)}
          {t.hits && !t.hits.list.length ? <Text style={type.body}>{`Nothing called \u201c${t.hits.of}\u201d.`}</Text> : null}
        </View>
        {looking || first ? null : (
          <>
            <Before title="You loved" list={t.before.loved} said={t.loves} mark="love" onPress={t.press} />
            <Before title="Not for you" list={t.before.not} said={t.nopes} mark="nope" onPress={t.press} />
          </>
        )}
      </ScrollView>
      <View style={[s.foot, flat && s.footFlat, {paddingBottom: under + 14}]} pointerEvents="box-none">
        {looking ? null : <Btn wide={!flat} label="Show me others" uiId="taste.more" busy={t.asking} disabled={!t.twelve} onPress={others} style={s.solid} />}
        <Btn wide={!flat} primary={!first || t.said} label={first && !t.said ? 'Skip' : 'Done'} uiId="taste.done" onPress={leave} style={first && !t.said ? s.solid : undefined} />
      </View>
      <Top bar={bar} title="Pick a few you loved" />
    </View>
  );
}

const Poster = React.memo(function Poster({t, on, mark, width, row, onPress}: {t: Said; on: boolean; mark: Mark; width: number; row?: boolean; onPress: (t: Said, mark: Mark) => void}) {
  const calm = useCalm();
  const lit = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => {
    if (calm) lit.setValue(on ? 1 : 0);
    else if (on) Animated.spring(lit, {toValue: 1, stiffness: 420, damping: 19, mass: 0.7, useNativeDriver: true}).start();
    else Animated.timing(lit, {toValue: 0, duration: 140, useNativeDriver: true}).start();
  }, [on, calm, lit]);
  const heart = Math.round(Math.min(34, width * 0.3));
  return (
    <Tap
      uiId={mark === 'love' ? 'taste.love' : 'taste.unnope'}
      accessibilityRole="checkbox"
      accessibilityState={{checked: on}}
      accessibilityLabel={t.title}
      onPress={() => {
        phoneNative.haptic(on ? 'tick' : 'confirm');
        onPress(t, mark);
      }}
      style={[s.poster, {width, height: Math.round(width * 1.5)}, row && !on && s.off]}>
      <Pic from={[t.poster || t.cover]} width={width} name={t.title} radius={radius.picture} />
      <Animated.View pointerEvents="none" style={[s.ring, {opacity: lit.interpolate({inputRange: [0, 0.4], outputRange: [0, 1], extrapolate: 'clamp'})}]} />
      <Animated.View pointerEvents="none" style={[s.heart, {width: heart, height: heart, borderRadius: heart / 2, transform: [{scale: lit}]}]}>
        <View style={mark === 'nope' && s.down}>
          <Icon name={mark === 'love' ? 'heart' : 'thumb'} size={Math.round(heart * 0.56)} color={INK} />
        </View>
      </Animated.View>
    </Tap>
  );
});

/** What was said another time, newest first: a tap takes it back, another puts it back. */
function Before({title, list, said, mark, onPress}: {title: string; list: Said[]; said: Answers; mark: Mark; onPress: (t: Said, mark: Mark) => void}) {
  if (!list.length) return null;
  return (
    <View style={s.before}>
      <Text style={[type.row, s.title]} accessibilityRole="header">
        {title}
      </Text>
      <FlatList
        horizontal
        data={list}
        extraData={said}
        keyExtractor={saidKey}
        showsHorizontalScrollIndicator={false}
        initialNumToRender={5}
        windowSize={3}
        overScrollMode="never"
        contentContainerStyle={s.row}
        renderItem={({item: x}) => <Poster row t={x} on={said.has(saidKey(x))} mark={mark} width={SMALL} onPress={onPress} />}
      />
    </View>
  );
}

const INK = '#06130d';
const s = StyleSheet.create({
  fill: {flex: 1},
  middle: {flex: 1, justifyContent: 'center'},
  field: {marginTop: 14},
  fieldFlat: {width: 300},
  grid: {flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: space.page},
  poster: {borderRadius: radius.picture, backgroundColor: colors.picture},
  off: {opacity: 0.35},
  ring: {...StyleSheet.absoluteFill, borderRadius: radius.picture, borderWidth: 3.5, borderColor: colors.good},
  heart: {position: 'absolute', right: 7, bottom: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.good},
  down: {transform: [{rotate: '180deg'}]},
  before: {marginTop: 28},
  title: {paddingHorizontal: space.page, marginBottom: 12},
  row: {gap: space.gap, paddingHorizontal: space.page},
  foot: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    gap: 10,
    paddingTop: 34,
    paddingHorizontal: space.page,
    experimental_backgroundImage: 'linear-gradient(0deg, rgba(7,7,13,0.96) 44%, rgba(7,7,13,0))',
  },
  footFlat: {justifyContent: 'flex-end', paddingTop: 14},
  // (posters pass behind it)
  solid: {backgroundColor: '#24223a'},
});
