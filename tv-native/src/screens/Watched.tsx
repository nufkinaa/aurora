// What you've watched: one line per film or show, newest first. OK opens it or takes it off the list;
// "Clear everything" asks once.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {FlatList, Image, StyleSheet, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Line from '../components/Line';
import NavRail from '../components/NavRail';
import PageHead from '../components/Page';
import {Empty, ErrorState} from '../components/States';
import {api, artSrc, HeroItem, WatchedTitle} from '../api';
import {useApp} from '../AppContext';
import {afterFocusLeaves, useFocusFallback, useListClaim} from '../focus';
import {useMe} from '../navSection';
import {leavePage} from '../navLock';
import {RootStackParamList} from '../navigation';
import {openItem} from '../openItem';
import {openActions} from '../overlay';
import theme, {useTvMetrics} from '../theme';
import {showToast} from '../toast';
import {useRouteShown} from '../useRouteShown';
import {capital, sinceWords} from '../when';

const {colors, spacing} = theme;
const POSTER_W = 30;
const POSTER_H = 44;

type Node = {requestTVFocus: () => void};
/** The new answer, in the order that stands here: the title one comes back from does not move under the remote. */
const inPlace = (was: WatchedTitle[], now: WatchedTitle[]) => {
  const fresh = new Map(now.map(x => [x.key, x]));
  const stay = was.filter(x => fresh.has(x.key)).map(x => fresh.get(x.key)!);
  const old = new Set(stay);
  return [...now.filter(x => !old.has(x)), ...stay];
};

export default function Watched({navigation}: NativeStackScreenProps<RootStackParamList, 'Watched'>) {
  const {profileId} = useApp();
  const kid = !!useMe(profileId)?.kids;
  const {safeBottom} = useTvMetrics();
  const [items, setItems] = useState<WatchedTitle[] | null | 'failed'>(null);
  const list = Array.isArray(items) ? items : [];
  const claim = useListClaim('watched', list.length > 0);

  // A line that goes leaves focus to the one after it.
  const nodes = useRef(new Map<string, Node | null>());
  const next = useRef<Node | null>(null);
  useFocusFallback(next as React.RefObject<Node>);
  const goes = (one: WatchedTitle) => {
    const i = list.findIndex(x => x.key === one.key);
    const near = list[i + 1] || list[i - 1];
    next.current = (near && nodes.current.get(near.key)) || null;
  };

  // Read on every return (it was watched to its end since, or is not watched after all); what is shown
  // stays until then.
  const live = useIsFocused();
  const asked = useRef(0); // (an answer from before something was taken off would bring it back: it counts no more)
  const load = useCallback(() => {
    const n = ++asked.current;
    setItems(was => (Array.isArray(was) ? was : null));
    api
      .watchHistory(profileId)
      .then(({items: now = []}) => n === asked.current && setItems(was => (Array.isArray(was) ? inPlace(was, now) : now)))
      .catch(() => setItems(was => (Array.isArray(was) ? was : 'failed')));
  }, [profileId]);
  useEffect(() => {
    if (live) load();
  }, [live, load]);
  useRouteShown(items !== null);

  const open = (one: WatchedTitle) => {
    goes(one); // (it may be gone from the list when one comes back)
    const item = {
      id: one.libraryId || one.imdbId!,
      type: one.type,
      title: one.title || '',
      cover: one.cover,
      ...(one.year ? {year: one.year} : {}),
      ...(one.imdbId ? {imdbId: one.imdbId} : {}),
      ...(one.libraryId ? {} : {source: 'stream'}),
    } as HeroItem;
    openItem(navigation, item);
  };
  const remove = async (one: WatchedTitle) => {
    goes(one);
    asked.current++;
    setItems(was => (Array.isArray(was) ? was.filter(x => x.key !== one.key) : was));
    try {
      await api.forgetHistory(profileId, one.key);
    } catch {
      // (this one alone comes back, where it was: another may have gone, or be on its way out)
      const under = new Set(list.slice(list.indexOf(one) + 1).map(x => x.key));
      setItems(was => {
        if (!Array.isArray(was)) return was;
        const at = was.findIndex(x => under.has(x.key));
        return at < 0 ? [...was, one] : [...was.slice(0, at), one, ...was.slice(at)];
      });
      showToast("Couldn't remove it. Try again.");
    }
  };
  // Once the panel has given the focus back. (Android gives the focus of a line that goes to the first thing on
  // the page: "Clear everything".)
  const takeOff = (one: WatchedTitle) =>
    afterFocusLeaves(() => {
      remove(one);
      next.current?.requestTVFocus();
    });
  const press = (one: WatchedTitle) => {
    const known = !!(one.libraryId || one.imdbId);
    if (kid) return known && open(one);
    openActions({
      title: one.title,
      sub: 'Removed, Aurora forgets where you stopped, on every device.',
      items: [
        ...(known ? [{label: 'Open', uiId: 'settings.history.open', onPress: () => open(one)}] : []),
        {label: 'Remove', danger: true, uiId: 'settings.history.remove', onPress: () => takeOff(one)},
      ],
    });
  };
  const clear = () =>
    openActions({
      title: 'Clear everything?',
      sub: 'Aurora forgets what you watched and where you stopped, on every device. Your list and your ratings stay.',
      items: [
        {label: 'Keep it', onPress: () => {}},
        {
          label: 'Clear everything',
          danger: true,
          uiId: 'settings.history.clear',
          onPress: () =>
            api
              .forgetHistory(profileId)
              .then(() => {
                asked.current++;
                setItems([]);
              })
              .catch(() => showToast("Couldn't clear it. Try again.")),
        },
      ],
    });

  return (
    <View style={styles.root}>
      <NavRail active="settings" />
      <PageHead title="What you've watched" fact={list.length ? 'Only you see this.' : null}>
        {list.length && !kid ? <Btn small label="Clear everything" onPress={clear} /> : null}
      </PageHead>
      {items === 'failed' ? (
        <View style={styles.middle}>
          <ErrorState message="Can't reach Aurora" detail="Check your connection, or give it a moment." onAction={load} />
        </View>
      ) : items && !items.length ? (
        <View style={styles.middle}>
          <Empty message="Nothing here" detail="What you watch shows up here, and only you see it." actionLabel="Back to Settings" onAction={() => leavePage(navigation)} />
        </View>
      ) : (
        <FlatList
          data={list}
          keyExtractor={one => one.key}
          initialNumToRender={9}
          windowSize={5}
          contentContainerStyle={[styles.list, {paddingBottom: safeBottom + spacing.lg}]}
          renderItem={({item: one, index}) => {
            const pic = artSrc(one.cover, POSTER_W).src;
            return (
              <Line
                ref={(n: Node | null) => {
                  if (n) nodes.current.set(one.key, n);
                  else nodes.current.delete(one.key);
                }}
                edgeLeft
                focus={claim(index)}
                uiId="settings.history.open"
                label={one.title}
                sub={one.type === 'show' ? `${one.episodes} episode${one.episodes === 1 ? '' : 's'}` : one.finished ? null : 'Not finished'}
                value={capital(sinceWords(one.at))}
                leading={<View style={styles.poster}>{pic ? <Image source={pic} style={StyleSheet.absoluteFill} fadeDuration={0} /> : null}</View>}
                leadingW={POSTER_W + 10}
                onPress={() => press(one)}
              />
            );
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  middle: {flex: 1, justifyContent: 'center', paddingBottom: 46},
  list: {width: 700 + spacing.contentLeft, paddingLeft: spacing.contentLeft, paddingTop: spacing.md, gap: 4},
  poster: {width: POSTER_W, height: POSTER_H, marginLeft: 10, borderRadius: 6, overflow: 'hidden', backgroundColor: colors.picture},
});
