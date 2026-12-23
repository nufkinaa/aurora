// What you've watched: a line per film or show, newest first. One that is taken off is let go when its
// Undo is over, or when you leave; "Clear everything" asks once.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {FlatList, StyleSheet, Text, View} from 'react-native';
import {api, HeroItem, WatchedTitle} from '../../api';
import {openActions} from '../../overlay';
import {pushScreen} from '../../rootNav';
import {showToast} from '../../toast';
import {capital, sinceWords} from '../../when';
import Bone from '../ui/Bone';
import Btn, {IconBtn} from '../ui/Btn';
import {useDockSpace} from '../ui/Dock';
import Empty from '../ui/Empty';
import Pic, {posterArt} from '../ui/Pic';
import Tap from '../ui/Tap';
import {colors, radius, space, type} from '../theme';

const UNDO_MS = 6000;
const PIC = {width: 46, height: 69};
const factsOf = (one: WatchedTitle) => [one.type === 'show' ? `${one.episodes} episode${one.episodes === 1 ? '' : 's'}` : one.finished ? null : 'Not finished', one.at ? capital(sinceWords(one.at)) : null].filter(Boolean).join(' · ');

/** A line of it as the cards and the title's page know a title. */
export const itemOf = (one: WatchedTitle) =>
  ({
    id: one.libraryId || one.imdbId!,
    type: one.type,
    title: one.title || '',
    cover: one.cover,
    ...(one.year ? {year: one.year} : {}),
    ...(one.imdbId ? {imdbId: one.imdbId} : {}),
    ...(one.libraryId ? {} : {source: 'stream'}),
  } as HeroItem);
const open = (one: WatchedTitle) => pushScreen('Detail', {item: itemOf(one)});

type SeenProps = {one: WatchedTitle; onRemove: ((one: WatchedTitle) => void) | null};
const Seen = React.memo(function Seen({one, onRemove}: SeenProps) {
  const name = one.title;
  const known = !!(one.libraryId || one.imdbId);
  return (
    <View style={s.line}>
      <Tap flat uiId="settings.history.open" disabled={!known} onPress={() => open(one)} accessibilityRole={known ? 'button' : undefined} accessibilityLabel={`${name}, ${factsOf(one)}`} style={s.go}>
        <View style={s.pic}><Pic from={posterArt(itemOf(one))} width={PIC.width} name={name || '?'} /></View>
        <View style={s.words}>
          <Text style={type.name} numberOfLines={2}>
            {name}
          </Text>
          <Text style={type.small}>{factsOf(one)}</Text>
        </View>
      </Tap>
      {onRemove ? <IconBtn icon="close" small says={`Remove ${name}`} uiId="settings.history.remove" color={colors.textFaint} onPress={() => onRemove(one)} style={s.x} /> : null}
    </View>
  );
});

type Props = {profileId: string; kid: number | null; head: React.ReactElement; onScroll: React.ComponentProps<typeof FlatList>['onScroll']};
export default function Watched({profileId, kid, head, onScroll}: Props) {
  const [items, setItems] = useState<WatchedTitle[] | null | 'failed'>(null);
  const [gone, setGone] = useState<string[]>([]);
  const load = useCallback(() => {
    setItems(null);
    api
      .watchHistory(profileId)
      .then(r => setItems(r.items || []))
      .catch(() => setItems('failed'));
  }, [profileId]);
  useEffect(load, [load]);

  const going = useRef(new Map<string, ReturnType<typeof setTimeout>>()).current;
  const drop = useCallback(
    (key: string) => {
      clearTimeout(going.get(key));
      if (!going.delete(key)) return;
      api.forgetHistory(profileId, key).catch(() => {
        setGone(g => g.filter(k => k !== key));
        showToast("Couldn't remove it. Try again.");
      });
    },
    [going, profileId],
  );
  useEffect(() => () => [...going.keys()].forEach(drop), [going, drop]);
  const remove = useCallback(
    (one: WatchedTitle) => {
      setGone(g => [...g, one.key]);
      going.set(
        one.key,
        setTimeout(() => drop(one.key), UNDO_MS),
      );
      showToast(`Removed ${one.title || 'it'}`, UNDO_MS, {
        label: 'Undo',
        onPress: () => {
          clearTimeout(going.get(one.key));
          if (going.delete(one.key)) setGone(g => g.filter(k => k !== one.key));
        },
      });
    },
    [going, drop],
  );
  const clear = () =>
    openActions({
      title: 'Clear everything?',
      sub: 'Aurora forgets what you watched and where you stopped, on every device. Your list and your ratings stay.',
      items: [
        {
          label: 'Clear everything',
          danger: true,
          uiId: 'settings.history.clear',
          onPress: () => {
            going.forEach(clearTimeout);
            going.clear();
            api
              .forgetHistory(profileId)
              .then(() => setItems([]))
              .catch(() => showToast("Couldn't clear it. Try again."));
          },
        },
        {label: 'Keep it', onPress: () => {}},
      ],
    });

  const list = Array.isArray(items) ? items.filter(x => !gone.includes(x.key)) : [];
  return (
    <FlatList
      data={list}
      keyExtractor={one => one.key}
      renderItem={({item}) => <Seen one={item} onRemove={kid === null ? remove : null} />}
      onScroll={onScroll}
      scrollEventThrottle={32}
      initialNumToRender={10}
      windowSize={7}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{paddingBottom: useDockSpace()}}
      ListHeaderComponent={
        <>
          {head}
          {list.length && kid === null ? (
            <View style={s.top}>
              <Text style={[type.small, s.words]}>Only you see this.</Text>
              <Btn quiet small label="Clear everything" uiId="settings.history.clear" onPress={clear} style={s.end} />
            </View>
          ) : null}
        </>
      }
      ListEmptyComponent={
        items === 'failed' ? (
          <Empty title="Can't reach Aurora" text="Check your connection, or give it a moment." action={{label: 'Try again', onPress: load}} />
        ) : items ? (
          <Empty title="Nothing here" text="What you watch shows up here, and only you see it." />
        ) : (
          <View style={s.bones}>
            {[0, 1, 2, 3, 4].map(i => (
              <View key={i} style={s.go}>
                <Bone w={PIC.width} h={PIC.height} r={radius.mark} />
                <Bone w={`${60 - i * 7}%`} h={18} />
              </View>
            ))}
          </View>
        )
      }
    />
  );
}

const s = StyleSheet.create({
  top: {flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: space.page},
  end: {marginRight: -12},
  line: {flexDirection: 'row', alignItems: 'center', gap: 6, marginHorizontal: space.page, borderBottomWidth: 1, borderBottomColor: colors.line},
  go: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 9},
  pic: {...PIC, borderRadius: radius.mark, overflow: 'hidden', backgroundColor: colors.picture},
  words: {flex: 1, minWidth: 0},
  x: {marginRight: -12},
  bones: {paddingHorizontal: space.page},
});
