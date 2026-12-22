// Movies and Shows: the word, the genres as words, then posters. RIGHT from the end of a row opens the
// panel with the order and what to leave out. What is on it, and in which order: browse.ts, useBrowse.ts.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {BackHandler, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Grid, {GridHandle, GridWaiting} from '../components/Grid';
import Line from '../components/Line';
import MiniSpinner from '../components/MiniSpinner';
import NavRail from '../components/NavRail';
import PageHead from '../components/Page';
import Sheet from '../components/Sheet';
import {Empty, ErrorState} from '../components/States';
import Words from '../components/Words';
import {api, HeroItem} from '../api';
import {useApp} from '../AppContext';
import {ADDED, genreOf, hereOnly, ORDERS, PLAIN, saysOf, View as BrowseView} from '../browse';
import {afterFocusLeaves, useIsLive} from '../focus';
import {canNavigate} from '../navLock';
import {useMe} from '../navSection';
import {RootStackParamList} from '../navigation';
import theme from '../theme';
import {useBrowse} from '../useBrowse';
import {useRouteShown} from '../useRouteShown';

const {colors, fontSize, spacing} = theme;
// the title's band, the words, and the air over the first row
const HEAD_H = 73 + 48 + 9;

export default function Browse({route, navigation}: NativeStackScreenProps<RootStackParamList, 'Browse'>) {
  const {kind} = route.params;
  const title = kind === 'show' ? 'Shows' : 'Movies';
  const {profileId} = useApp();
  const child = useMe(profileId)?.kids?.maxAge != null;
  const {shown, open, next} = useBrowse(kind, profileId);
  const {view, items, state} = shown;
  const waiting = state === 'first';
  useRouteShown(!waiting);

  const [genres, setGenres] = useState<string[]>([]);
  useEffect(() => {
    let on = true;
    api.catalogGenres(kind).then(
      r => on && setGenres(r.genres || []),
      () => {},
    );
    return () => {
      on = false;
    };
  }, [kind]);

  const grid = useRef<GridHandle>(null);
  const live = useIsLive();
  useEffect(() => {
    if (!live) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!grid.current?.deep()) return false;
      grid.current.top();
      return true;
    });
    return () => sub.remove();
  }, [live]);

  const openTitle = useCallback((item: HeroItem) => canNavigate(navigation) && navigation.push('Detail', {item}), [navigation]);

  // ---- the panel ----
  const [panel, setPanel] = useState(false);
  const openPanel = useCallback(() => setPanel(true), []);
  const closePanel = useCallback(() => setPanel(false), []);
  // (the panel gives the focus back to the card it was opened from; only then may the page move)
  const change = (patch: Partial<BrowseView>) => {
    closePanel();
    afterFocusLeaves(() => {
      grid.current?.top();
      open({...view, ...patch});
    });
  };
  const surprise = () => {
    closePanel();
    const pick = items[Math.floor(Math.random() * items.length)];
    if (pick) afterFocusLeaves(() => openTitle(pick));
  };

  const pickWord = (word: string) => open({...view, word, ...(word === ADDED ? {order: 'popular' as const, here: false} : null)});
  const says = saysOf(view);
  const genre = genreOf(view);
  const what = title.toLowerCase();
  const head = (
    <>
      <PageHead title={title} fact={says}>
        <Btn uiId="browse.sort.open" small label="" icon="sliders" edgeLeft onPress={openPanel} />
      </PageHead>
      <TVFocusGuideView autoFocus>
        <Words
          words={[{id: '', label: 'All'}, {id: ADDED, label: 'Recently added'}, ...genres.map(g => ({id: g, label: g}))]}
          on={view.word}
          onPick={pickWord}
          inset={spacing.contentLeft}
          uiId="browse.genre.pick"
        />
      </TVFocusGuideView>
    </>
  );

  const failed = state === 'failed';
  const empty = waiting ? (
    <GridWaiting />
  ) : failed ? (
    <ErrorState message="This page could not be loaded" detail="The server didn't answer." onAction={next} />
  ) : view.word || says ? (
    <Empty
      message="Nothing fits that"
      detail={genre ? `No ${genre.toLowerCase()} ${what} here${child ? ' for this age' : says ? ' with these filters' : ''}.` : `No ${what} left with these filters.`}
      actionLabel={`Show all ${what}`}
      claimFocus={false}
      onAction={() => open(PLAIN)}
    />
  ) : (
    <Empty
      message={child ? 'Nothing for this age here yet' : 'Nothing here yet'}
      detail={`${title} appear here as soon as they are in the library.`}
      actionLabel="Look again"
      onAction={next}
    />
  );
  const foot =
    !items.length || waiting ? null : state === 'more' ? (
      <View style={styles.foot}>
        <MiniSpinner />
      </View>
    ) : failed ? (
      <View style={styles.foot}>
        <Text style={styles.note}>The rest could not be loaded.</Text>
        <Btn uiId="browse.retry" small label="Try again" onPress={next} />
      </View>
    ) : null;

  return (
    <View style={styles.root}>
      <Grid
        ref={grid}
        head={head}
        headH={HEAD_H}
        groups={useGroup(items)}
        empty={empty}
        foot={foot}
        dim={waiting}
        tick={!hereOnly(view)}
        onOpen={openTitle}
        onRight={openPanel}
        onEnd={failed ? undefined : next}
      />
      <NavRail active={kind === 'show' ? 'shows' : 'movies'} disabled={panel} />
      {panel ? (
        <Sheet title={title} onClose={closePanel}>
          {ORDERS.map(o => {
            const on = view.order === o.id && view.word !== ADDED;
            return <Line key={o.id} label={o.label} on={on} focus={on || (view.word === ADDED && o === ORDERS[0])} uiId="browse.option.pick" onPress={() => change({order: o.id, ...(view.word === ADDED ? {word: ''} : null)})} />;
          })}
          <View style={styles.gap} />
          <Line label="Not watched yet" on={view.unseen} uiId="browse.unwatched" onPress={() => change({unseen: !view.unseen})} />
          <Line label="On this server" on={hereOnly(view)} uiId="browse.here" onPress={() => change(view.word === ADDED ? {word: '', here: false} : {here: !view.here})} />
          <View style={styles.gap} />
          <Line label="Surprise me" icon="sparkle" uiId="browse.surprise" onPress={surprise} />
        </Sheet>
      ) : null}
    </View>
  );
}
// (one list, and the same object while it is the same list)
const useGroup = (items: HeroItem[]) => React.useMemo(() => [{items}], [items]);

const styles = StyleSheet.create({
  root: {flex: 1},
  gap: {height: 14},
  foot: {alignItems: 'center', gap: 10, paddingVertical: spacing.lg},
  note: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 22},
});
