// Movies and Shows: two words that change places, the genres as a line of words, then posters. What
// comes next and in which order: ../../useBrowse.ts and browse.ts.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {useRoute, RouteProp} from '@react-navigation/native';
import {api, HeroItem} from '../../api';
import {useApp} from '../../AppContext';
import {ADDED, byAdded, hereOnly, Kind, Order, PLAIN, sameView, saysOf, View as Wanted} from '../../browse';
import type {RootStackParamList} from '../../navigation';
import {openItem} from '../../openItem';
import {openPeek} from '../../overlay';
import {useBrowse} from '../../useBrowse';
import {useRouteShown} from '../../useRouteShown';
import {usePNav} from '../nav';
import {onReselect} from '../tabs';
import {IconBtn} from '../ui/Btn';
import Empty from '../ui/Empty';
import Grid, {BoneGrid, GridList} from '../ui/Grid';
import Head from '../ui/Head';
import Menu from '../ui/Menu';
import {Trouble} from '../ui/Note';
import Top, {useTop} from '../ui/Top';
import Words from '../ui/Words';
import {colors, space} from '../theme';

const NAME: Record<Kind, string> = {movie: 'Movies', show: 'Shows'};
const ORDERS: {id: Order; label: string}[] = [
  {id: 'popular', label: 'Popular'},
  {id: 'added', label: 'Recently added'},
  {id: 'new', label: 'Newest'},
  {id: 'top', label: 'Top rated'},
];

export default function Browse() {
  const route = useRoute<RouteProp<RootStackParamList, 'Browse'>>();
  const [kind, setKind] = useState<Kind>(route.params?.kind === 'show' ? 'show' : 'movie');
  return <Page key={kind} kind={kind} onOther={setKind} />;
}

function Page({kind, onOther}: {kind: Kind; onOther: (k: Kind) => void}) {
  const nav = usePNav();
  const {profileId} = useApp();
  const top = useTop();
  const list = useRef<GridList>(null);
  const {shown, open, next} = useBrowse(kind, profileId);
  const {view, items, state} = shown;
  useRouteShown(state !== 'first');
  const [genres, setGenres] = useState<string[]>([]);
  useEffect(() => {
    let on = true;
    api.catalogGenres(kind).then(r => on && setGenres(r.genres || []), () => {});
    return () => {
      on = false;
    };
  }, [kind]);
  useEffect(() => onReselect(t => t === 'browse' && list.current?.scrollToOffset({offset: 0, animated: true})), []);

  // Another genre or order starts at its top, once its posters are here.
  const seen = useRef(view);
  useEffect(() => {
    if (state === 'first' || sameView(seen.current, view)) return;
    seen.current = view;
    list.current?.scrollToOffset({offset: 0, animated: false});
  }, [state, view]);

  const press = useCallback((i: HeroItem) => openItem(nav, i), [nav]);
  const menu = useCallback((i: HeroItem) => openPeek(i), []);
  const other: Kind = kind === 'show' ? 'movie' : 'show';
  const what = NAME[kind].toLowerCase();
  const plain = sameView(view, PLAIN);
  const header = (
    <Head
      title={NAME[kind]}
      beside={{title: NAME[other], first: kind === 'show', uiId: other === 'show' ? 'nav.shows' : 'nav.movies', onPress: () => onOther(other)}}
      right={<SortAndFilter view={view} onChange={open} />}>
      <Words
        words={[{key: '', label: 'All'}, {key: ADDED, label: 'Recently added'}, ...genres.map(g => ({key: g, label: g}))]}
        value={view.word}
        onChange={word => open({...view, word, order: view.order === 'added' ? 'popular' : view.order})}
        uiId="browse.genre.pick"
        style={s.genres}
      />
    </Head>
  );
  return (
    <View style={s.root}>
      <Grid
        listRef={list}
        items={items}
        dim={state === 'first' && items.length > 0}
        onPress={press}
        onMenu={menu}
        onScroll={top.onScroll}
        onEndReached={state === 'ready' ? next : undefined}
        header={header}
        empty={
          state === 'first' ? (
            <BoneGrid />
          ) : state === 'failed' ? null : plain ? (
            <Empty title="Nothing here yet" text={`${NAME[kind]} appear here as soon as they are in the library.`} />
          ) : (
            <Empty
              title="Nothing fits that"
              text={view.word && view.word !== ADDED ? `No ${view.word.toLowerCase()} ${what} here with these filters.` : `No ${what} left with these filters.`}
              action={{label: `Show all ${what}`, uiId: 'browse.filter.clear', onPress: () => open(PLAIN)}}
            />
          )
        }
        footer={
          state === 'more' ? (
            <BoneGrid rows={1} />
          ) : state === 'failed' ? (
            <Trouble text={items.length ? "The rest couldn't be loaded." : "This page couldn't be loaded."} uiId="browse.retry" onAgain={next} />
          ) : null
        }
      />
      <Top bar={top} title={NAME[kind]} />
    </View>
  );
}

function SortAndFilter({view, onChange}: {view: Wanted; onChange: (v: Wanted) => void}) {
  const [up, setUp] = useState(false);
  const set = saysOf(view);
  const here = hereOnly(view);
  const added = byAdded(view);
  const pick = (id: Order) => () => {
    const genre = view.word === ADDED ? '' : view.word;
    onChange(id === 'added' && !genre ? {...view, word: ADDED, order: 'popular'} : {...view, word: genre, order: id});
  };
  return (
    <>
      <IconBtn icon="sort" says={set ? `Sort and filter: ${set}` : 'Sort and filter'} uiId="browse.sort.open" color={set ? colors.accent : colors.text} onPress={() => setUp(true)} style={s.sort} />
      <Menu
        visible={up}
        title="Sort and filter"
        onClose={() => setUp(false)}
        lines={[
          ...ORDERS.map(o => ({label: o.label, chosen: o.id === 'added' ? added : !added && o.id === view.order, uiId: 'browse.option.pick', onPress: pick(o.id)})),
          '-',
          {label: 'Not watched yet', chosen: view.unseen, uiId: 'browse.unwatched', onPress: () => onChange({...view, unseen: !view.unseen})},
          {
            label: 'On this server',
            chosen: here,
            uiId: 'browse.here',
            onPress: () => onChange(here ? {...view, word: view.word === ADDED ? '' : view.word, order: view.order === 'added' ? 'popular' : view.order, here: false} : {...view, here: true}),
          },
        ]}
      />
    </>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  // (it runs to both sides of the screen)
  genres: {marginHorizontal: -space.page, marginTop: 6},
  sort: {marginRight: -11},
});
