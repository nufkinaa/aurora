// Somebody from a film: their photo, two lines, and what they made, what is here first. It opens over
// whatever is open; a press on a poster opens the title.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {FlatList, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {api, HeroItem, PersonCredit, PersonData} from '../../api';
import {openItem} from '../../openItem';
import {closeOverlay, openPanel} from '../../overlay';
import {pushScreen, rootNav, whenBackHere} from '../../rootNav';
import {track} from '../../usage';
import Bone from '../ui/Bone';
import Card from '../ui/Card';
import Empty from '../ui/Empty';
import Portrait from '../ui/Portrait';
import Sheet, {useCloseSheet, useSheetEnd} from '../ui/Sheet';
import {space, type} from '../theme';

type Who = {id?: string | null; name: string; role?: string | null; photo?: string | null};
type Of = {of?: string | null; type?: 'movie' | 'series' | null};
type Left = {data: PersonData; titles: Theirs[]; y: number}; // the list as it was when a title was opened from it
export const openPerson = (who: Who, from: Of = {}, left?: Left) => openPanel(<PersonSheet who={who} from={from} left={left} />);

const KNOWN: Record<string, string> = {Acting: 'Actor', Directing: 'Director', Writing: 'Writer', Production: 'Producer', Sound: 'Composer', Camera: 'Cinematographer', Editing: 'Editor', Creator: 'Creator'};
const DID: Record<string, string> = {directing: 'Director', creating: 'Creator', writing: 'Writer', producing: 'Producer', music: 'Composer', camera: 'Camera', editing: 'Editor'};
const LATER = 2600; // (some titles were still being looked up: asked once more)
const COLS = 3;
const year = (iso?: string | null) => (iso && /^\d{4}/.test(iso) ? iso.slice(0, 4) : null);
type Theirs = HeroItem & {did: string};
const itemOf = (c: PersonCredit): Theirs => ({
  id: c.inLibrary || `disc:${c.imdbId}`,
  inLibrary: c.inLibrary || null,
  source: c.inLibrary ? 'downloaded' : 'stream',
  imdbId: c.imdbId,
  type: c.type === 'show' ? 'show' : 'movie',
  title: c.title,
  year: c.year || undefined,
  cover: c.poster,
  poster: c.poster,
  genres: c.genres || [],
  rating: c.rating || null,
  did: [c.year, (c.dept === 'acting' && c.role) || DID[c.dept]].filter(Boolean).join(' · '),
});

function PersonSheet({who, from, left}: {who: Who; from: Of; left?: Left}) {
  const {profileId} = rootNav();
  const [data, setData] = useState<PersonData | null>(left?.data || null);
  // what the second answer adds stands after the rest: nothing moves
  const [titles, setTitles] = useState<Theirs[]>(left?.titles || []);
  const [failed, setFailed] = useState<'unknown' | 'away' | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (left) return;
    if (!turn) track('feat', {f: 'person'});
    let live = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const have = new Set<string>();
    const ask = (last: boolean) =>
      api.person(who.id || `name:${who.name}`, {...from, profile: profileId}).then(
        d => {
          if (!live) return;
          if (d.error) return setFailed('unknown');
          const fresh = d.credits.filter(c => c.imdbId && !have.has(c.imdbId) && !!have.add(c.imdbId));
          setTitles(t => [...t, ...fresh.filter(c => c.inLibrary).map(itemOf), ...fresh.filter(c => !c.inLibrary).map(itemOf)]);
          setData(d);
          if (d.partial && !last) again = setTimeout(() => ask(true), LATER);
        },
        e => live && !last && setFailed([404, 503].includes((e as {status?: number}).status || 0) ? 'unknown' : 'away'),
      );
    ask(false);
    return () => {
      live = false;
      clearTimeout(again);
    };
  }, [turn, who, from, left, profileId]);
  const retry = () => {
    setFailed(null);
    setTurn(n => n + 1);
  };
  const born = year(data?.born);
  const life = born && (year(data?.died) ? `${born} to ${year(data?.died)}` : `born ${born}`);
  return (
    <Sheet onClose={closeOverlay} scroll={false} pad={0} title={data?.name || who.name} sub={[who.role || KNOWN[data?.knownFor || ''], life].filter(Boolean).join(' · ') || ' '} before={<Portrait name={who.name} photo={data?.photos?.[0]?.url || who.photo} size={74} />}>
      <Body data={data} titles={titles} failed={failed} name={who.name} onRetry={retry} from={left?.y} again={y => openPerson(who, from, data ? {data, titles, y} : undefined)} />
    </Sheet>
  );
}

type BodyProps = {data: PersonData | null; titles: Theirs[]; failed: 'unknown' | 'away' | null; name: string; onRetry: () => void; from?: number; again: (y: number) => void};
function Body({data, titles, failed, name, onRetry, from = 0, again}: BodyProps) {
  const close = useCloseSheet();
  const {width, height} = useWindowDimensions();
  const [wide, setWide] = useState(false);
  const w = Math.floor((Math.min(width, 560) - space.page * 2 - space.gap * (COLS - 1)) / COLS);
  // Back from one of them comes to this list again, at the same place
  const back = useRef(again);
  back.current = again;
  const y = useRef(from);
  const list = useRef<FlatList<Theirs[]>>(null);
  const there = useRef(!from);
  const end = useSheetEnd();
  const open = useCallback(
    (i: HeroItem) =>
      close(() => {
        whenBackHere(() => back.current(y.current));
        openItem(rootNav().nav, i);
      }),
    [close],
  );
  const rows = useMemo(() => Array.from({length: Math.ceil(titles.length / COLS)}, (_, r) => titles.slice(r * COLS, r * COLS + COLS)), [titles]);
  const nobody =
    failed === 'unknown' ? (
      <Empty title="Nothing more is known here" action={{label: 'Search the name', uiId: 'person.search', onPress: () => close(() => pushScreen('Search', {q: name}))}} />
    ) : failed ? (
      <Empty title="Can't reach Aurora" text="Check your connection, or give it a moment." action={{label: 'Try again', uiId: 'person.retry', onPress: onRetry}} />
    ) : data ? (
      <Empty small text={data.kids ? 'Nothing of theirs is for you yet.' : 'No movies or shows are known.'} />
    ) : (
      <View style={[s.row, {gap: space.gap}]}>
        {[0, 1, 2].map(i => (
          <Bone key={i} w={w} h={w * 1.5} />
        ))}
      </View>
    );
  return (
    <FlatList
      ref={list}
      style={{height: height * 0.7}}
      onScroll={e => void (y.current = e.nativeEvent.contentOffset.y)}
      scrollEventThrottle={64}
      onContentSizeChange={(_, h) => {
        if (there.current || h < from + height * 0.7 - 2) return;
        there.current = true;
        list.current?.scrollToOffset({offset: from, animated: false});
      }}
      data={rows}
      keyExtractor={(_, i) => String(i)}
      nestedScrollEnabled
      showsVerticalScrollIndicator={false}
      contentContainerStyle={[s.body, {paddingBottom: end}]}
      initialNumToRender={from ? Math.ceil((from + height) / (w * 1.5)) : 4}
      windowSize={5}
      ListHeaderComponent={
        data?.bio ? (
          <Text style={[type.body, s.bio]} numberOfLines={wide ? undefined : 2} onPress={() => setWide(v => !v)} accessibilityRole="button" accessibilityHint={wide ? 'Shows less' : 'Shows all of it'}>
            {data.bio}
          </Text>
        ) : null
      }
      ListEmptyComponent={nobody}
      renderItem={({item: r}) => (
        <View style={[s.row, {gap: space.gap}]}>
          {r.map(i => (
            <Card key={i.imdbId} item={i} width={w} words={i.did} onPress={open} />
          ))}
        </View>
      )}
    />
  );
}

const s = StyleSheet.create({
  body: {paddingHorizontal: space.page, paddingTop: 8},
  bio: {marginBottom: 20},
  row: {flexDirection: 'row', marginBottom: 16},
});
