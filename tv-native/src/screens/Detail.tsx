// A title's page, one for everything: a film or a show, here or not yet. The picture with its name, the
// horizon lit as far as this person is, one button; under it, in the same sliding column as Home's, the
// episodes, who is in it, what is like it and the films it belongs with. What it knows: title/useTitle.ts.
import React, {useCallback, useEffect, useMemo, useRef} from 'react';
import {Animated, StyleSheet, Text, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import {ALL_IN_ORDER} from '../components/Card';
import Column, {ColumnApi} from '../components/Column';
import Ends from '../components/Ends';
import {Acts, GAP, HeroPicture, Name, styles as hero} from '../components/HomeHero';
import Icon from '../components/Icon';
import NavRail from '../components/NavRail';
import Row from '../components/Row';
import {Empty, ErrorState} from '../components/States';
import type {StripApi} from '../components/Strip';
import {HeroItem} from '../api';
import {pressMovedFocus, afterFocusLeaves, railOpen, requestRailOpen, useFocusFallback, useIsLive, useTVKeys} from '../focus';
import {colRowId, COL_TOP_ID, columnTargets, Layout, restOffset} from '../homeLayout';
import {bannerLine, ltr, notesShown} from '../householdRecs';
import {RootStackParamList} from '../navigation';
import {canNavigate} from '../navLock';
import {openItem, pageOf} from '../openItem';
import {warmItem} from '../prefetch';
import theme, {EASE, onPicture, useTvMetrics} from '../theme';
import {useAround} from '../title/around';
import {asCard, epCode, factsOf} from '../title/data';
import Episodes from '../title/Episodes';
import {People} from '../title/Faces';
import {openMore} from '../title/More';
import {usePage} from '../title/usePage';
import {openVersions} from '../title/Versions';
import {useArrived} from '../useArrived';
import {useRouteShown} from '../useRouteShown';

const {colors, spacing, motion} = theme;
let columnLinks = 0;
/** Focus rests on a card this much longer than its page took to make: the shelves below are made as well. */
const MAKE_WHOLE_MS = 700;
const AGAIN_MS = 5000;

export default function Detail({route, navigation}: NativeStackScreenProps<RootStackParamList, 'Detail'>) {
  const live = useIsLive();
  const {height, heroH, safeBottom} = useTvMetrics();
  const playRef = useRef<{requestTVFocus?: () => void} | null>(null);
  useFocusFallback(playRef as never);
  const onPlay = useRef(false);
  const {page, setSeason, from, listed, list, line, waiting, act} = usePage(route.params, navigation, live, {
    versions: openVersions,
    then: afterFocusLeaves,
    // (the server took its time over it, and the menu has been opened meanwhile: the focus stays there)
    onWait: () => void (railOpen() || playRef.current?.requestTVFocus?.()),
    onPlay: () => onPlay.current,
  });
  const {t, gone, ready, season, place, profileId, cut, askAgain} = page;
  const arrived = useArrived(MAKE_WHOLE_MS);
  const around = useAround(t, ready && arrived, profileId, live && !cut);
  useRouteShown(ready || !!gone);
  // (the server did not answer: what the page could not say is asked for again)
  useEffect(() => {
    if (!cut || !live) return;
    const again = setTimeout(askAgain, AGAIN_MS);
    return () => clearTimeout(again);
  }, [cut, live, askAgain]);

  // ---- the column -------------------------------------------------------------------------------------------------------
  const link = useRef(`title-${++columnLinks}`).current;
  const column = useRef<ColumnApi | null>(null);
  const rows = [season && 'episodes', around.people.length && 'people', around.similar.length && 'similar', around.series && 'series'].filter(Boolean) as string[];
  const rowsNow = useRef(rows);
  rowsNow.current = rows;
  const box = useRef(new Map<string, {y: number; h: number}>()).current;
  const colH = useRef(0);
  const focusRow = useRef(''); // '': the first screen's buttons
  const travelled = useRef(0);
  /** Brings the column to where the shelf in focus belongs (the native side has usually started already). */
  const rest = useCallback(() => {
    const L: Layout = {tops: rowsNow.current.map(k => box.get(k)?.y as number), h: rowsNow.current.map(k => box.get(k)?.h as number), viewportH: height};
    column.current?.setTargets(columnTargets(L, colH.current, spacing.pageY));
    const at = rowsNow.current.indexOf(focusRow.current);
    const to = at < 0 ? 0 : restOffset(at, L, colH.current, spacing.pageY);
    if (to == null || to === travelled.current) return;
    travelled.current = to;
    column.current?.slideTo(0 - to);
  }, [box, height]);
  const toRow = useCallback(
    (key: string) => {
      if (focusRow.current === key) return;
      focusRow.current = key;
      rest();
    },
    [rest],
  );
  const onEpisodes = useCallback(() => toRow('episodes'), [toRow]);
  const onPeople = useCallback(() => toRow('people'), [toRow]);
  const onPoster = useCallback(
    (item: HeroItem, index: number) => {
      toRow(rowsNow.current[index]);
      if (!item.cta) warmItem(item, pageOf);
    },
    [toRow],
  );
  const holdsEpisodes = useCallback(() => focusRow.current === 'episodes', []);
  const strip = useRef<StripApi>(null);
  // UP from the buttons opens the rail, as on Home.
  const onButtons = useRef(false);
  const onHero = useCallback(
    (on: boolean) => {
      onButtons.current = on;
      if (on) toRow('');
    },
    [toRow],
  );
  useTVKeys(
    useCallback((evt: {eventType: string}) => {
      // (not the press that only just arrived here from the shelf below)
      if (evt.eventType === 'up' && onButtons.current && !focusRow.current && !pressMovedFocus()) requestRailOpen();
    }, []),
  );
  const open = useCallback((item: HeroItem) => openItem(navigation, item), [navigation]);
  const {series} = around;
  const seriesRow = useMemo(() => series && [...series.items, ...(series.id ? [{id: ALL_IN_ORDER, title: 'All of them, in order', cta: true} as HeroItem] : [])], [series]);
  const seriesId = series?.id;
  const openSeries = useCallback(
    (item: HeroItem) => {
      if (item.id !== ALL_IN_ORDER) return openItem(navigation, item);
      if (canNavigate(navigation)) navigation.push('Franchise', {id: seriesId!});
    },
    [navigation, seriesId],
  );

  // ---- the first screen ---------------------------------------------------------------------------------------------------
  const face = useMemo(() => asCard(t), [t]);
  const come = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (ready) Animated.timing(come, {toValue: 1, duration: motion.med, easing: EASE, useNativeDriver: true, isInteraction: false}).start();
  }, [ready, come]);

  const section = t.isShow ? 'shows' : 'movies';
  if (gone) {
    const home = () => navigation.popToTop();
    return (
      <View style={styles.center}>
        {gone.why === 'failed' ? (
          <ErrorState message="Couldn't load this page" detail={gone.message} onAction={page.retry} />
        ) : gone.why === 'closed' ? (
          <Empty message={page.kids ? 'This one is for grown-ups' : 'Not for this profile'} detail={gone.message} actionLabel="Go to Home" onAction={home} />
        ) : (
          <Empty message="It isn't here any more" detail="Somebody took it off the server." actionLabel="Go to Home" onAction={home} />
        )}
        <NavRail key="menu" active={section} />
      </View>
    );
  }
  const note = notesShown(from)[0] || bannerLine(from);
  const small = waiting
    ? waiting.ep && [epCode(waiting.ep), waiting.ep.name].filter(Boolean).join(', ')
    : t.lib?.unavailable?.message || (act.looking ? 'Looking for a good copy' : null) || (place.done ? page.liked?.said || "You've watched it" : null) || line || (note ? ltr(note) : null);
  const facts = factsOf(t);
  return (
    <View style={styles.root}>
      <HeroPicture item={face} link={link} share={waiting ? waiting.share : place.share} power={place.done && !waiting ? 0.45 : 1} />
      <Column
        style={styles.column}
        link={link}
        api={column}
        onReady={rest}
        pointerEvents="box-none"
        onLayout={e => {
          colH.current = e.nativeEvent.layout.height;
          rest();
        }}>
        <View style={[hero.words, {height: heroH + GAP}]} nativeID={COL_TOP_ID} collapsable={false}>
          <Name name={t.name} imdb={t.imdbId} />
          {small ? (
            <Text style={hero.small} numberOfLines={1}>
              {small}
            </Text>
          ) : null}
          {waiting ? (
            <Text style={hero.big}>{waiting.words}</Text>
          ) : (
            <>
              <View style={styles.facts}>
                {t.score ? (
                  <View style={styles.score}>
                    <Icon name="star" size={15} color={colors.star} />
                    <Text style={styles.fact}>{Number(t.score).toFixed(1)}</Text>
                  </View>
                ) : null}
                {facts.map(f => (
                  <Text key={f} style={styles.fact}>
                    {f}
                  </Text>
                ))}
                {place.resume || (!t.isShow && t.lib && t.length && !place.done && !line) ? <Ends seconds={place.resume ? place.minutes * 60 : t.length} style={styles.fact} /> : null}
              </View>
              {/* (its room is kept until it is known: the name does not jump) */}
              <Animated.View style={[!ready && styles.storyRoom, {opacity: come}]}>
                {t.story ? (
                  <Text style={styles.story} numberOfLines={2}>
                    {t.story}
                  </Text>
                ) : null}
              </Animated.View>
            </>
          )}
          <Acts main={playRef}>
            {first => (
              <>
                {/* one and the same button whatever it says, so that focus stays on it */}
                <Btn
                  uiId="detail.play"
                  ref={first as never}
                  primary
                  icon={waiting || act.nothing ? undefined : 'play'}
                  label={act.word}
                  busy={act.busy}
                  dim={act.nothing}
                  hasTVPreferredFocus
                  edgeLeft
                  onFocusChange={on => {
                    onPlay.current = on;
                    onHero(on);
                  }}
                  onPress={act.press}
                />
                {waiting?.stop ? <Btn key="stop" uiId="detail.download.cancel" label="Stop" onFocusChange={onHero} onPress={waiting.stop} /> : null}
                {!waiting && season ? <Btn key="episodes" uiId="detail.season.open" label="Episodes" onFocusChange={onHero} onPress={() => strip.current?.focus()} /> : null}
                <Btn key="list" uiId="detail.mylist" label="" icon={listed ? 'check' : 'plus'} onFocusChange={onHero} onPress={() => list(!listed)} />
                <Btn key="more" uiId="detail.more" label="" icon="more" onFocusChange={onHero} onPress={() => openMore(page)} />
              </>
            )}
          </Acts>
        </View>
        {rows.map((key, i) => (
          <View
            key={key}
            nativeID={colRowId(i)}
            collapsable={false}
            onLayout={e => {
              const {y, height: h} = e.nativeEvent.layout;
              box.set(key, {y, h});
              rest();
            }}>
            {key === 'episodes' ? (
              <Episodes page={page} strip={strip} onSeason={setSeason} onFocus={onEpisodes} holdsFocus={holdsEpisodes} />
            ) : key === 'people' ? (
              <People people={around.people} t={t} onFocus={onPeople} />
            ) : key === 'similar' ? (
              <Row title="More like this" items={around.similar} onSelect={open} onItemFocus={onPoster} rowIndex={i} />
            ) : (
              <Row title={series!.title} items={seriesRow!} onSelect={openSeries} onItemFocus={onPoster} rowIndex={i} />
            )}
          </View>
        ))}
        <View style={{height: safeBottom}} />
      </Column>
      <NavRail key="menu" active={section} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  column: {position: 'absolute', top: 0, left: 0, right: 0},
  facts: {flexDirection: 'row', alignItems: 'center', gap: 16, height: 22, marginTop: 14},
  score: {flexDirection: 'row', alignItems: 'center', gap: 5},
  fact: {...onPicture, color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '600'},
  storyRoom: {minHeight: 52},
  story: {...onPicture, color: colors.text, fontSize: 17, lineHeight: 23, maxWidth: 560, marginTop: 6},
});
