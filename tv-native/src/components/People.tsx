// Who is in this, and one of them: the panel over a paused film or a title's page. A press on a person
// opens what they made; a press on a title puts it on My List, or takes it off again.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, FlatList, Image, StyleSheet, Text, View} from 'react-native';
import Face from './Face';
import Line from './Line';
import Sheet, {LIST_FADE, Group, Say, sheetStyles} from './Sheet';
import {artSrc, HeroItem, ImgSource, LIST_ADDED, PersonCredit, XrayPerson, XrayQuery} from '../api';
import {useFocusFallback} from '../focus';
import {setMyList} from '../myList';
import {rootNav} from '../rootNav';
import {didOf, lifeOf, usePerson, useWhoIsIn, Who} from '../title/people';
import {showToast} from '../toast';
import {track} from '../usage';
import theme from '../theme';

const {colors} = theme;
const MAX_TITLES = 40;
const AWAY = "That didn't load. Try again in a moment.";

/** Beside a film that stands: whose face is that? The picture stays as bright as it is. */
export function PeopleSheet({query, title, onClose: close}: {query: XrayQuery; title: string; onClose: () => void}) {
  const {data, groups, waiting, nobody, away} = useWhoIsIn(query);
  const [person, setPerson] = useState<XrayPerson | null>(null);
  useEffect(() => {
    track('feat', {f: 'xray_tv'});
  }, []);
  const ep = data?.episode;
  return (
    <>
      <Sheet overFilm title="Who is in this" sub={ep ? `${title}, season ${ep.season}, episode ${ep.episode}` : data?.title || title} onClose={close}>
        {waiting ? <Waiting /> : null}
        {nobody ? (
          <>
            <Say>{away ? AWAY : 'Nobody is known for this one yet.'}</Say>
            <Line label="Close" focus onPress={close} />
          </>
        ) : null}
        {groups.map((g, at) => (
          <React.Fragment key={g.title || 'cast'}>
            {g.title ? <Group>{g.title}</Group> : null}
            {g.people.map((p, i) => (
              <Line key={`${p.name}${i}`} leading={<Face name={p.name} uri={p.photo} />} label={p.name} sub={p.role || p.job} focus={!at && !i} onPress={() => setPerson(p)} />
            ))}
          </React.Fragment>
        ))}
      </Sheet>
      {person ? <PersonSheet who={person} of={data?.imdbId || query.imdbId} type={data?.type || query.type} overFilm onClose={() => setPerson(null)} /> : null}
    </>
  );
}

// (something must hold the focus while a panel loads, or the remote moves the page under it)
const Waiting = () => (
  <>
    <ActivityIndicator color={colors.text} style={styles.wait} />
    <Line label="One moment" focus off />
  </>
);

const Title = React.memo(function Title({c, listed, focus, first, onPress}: {c: PersonCredit; listed: boolean; focus: boolean; first?: React.Ref<unknown>; onPress: (c: PersonCredit) => void}) {
  const pic = artSrc(c.poster, 34).src;
  return (
    <Line
      ref={first}
      leading={<View style={styles.poster}>{pic ? <Image source={pic as ImgSource} style={styles.posterPic} resizeMode="cover" fadeDuration={0} /> : null}</View>}
      leadingW={34}
      label={c.title}
      sub={[c.year, didOf(c)].filter(Boolean).join(', ')}
      value={c.watched ? 'Watched' : null}
      on={listed}
      focus={focus}
      onPress={() => onPress(c)}
    />
  );
});

/** One person and what they made. */
export function PersonSheet({who, of, type, overFilm, onClose}: Who & {overFilm?: boolean; onClose: () => void}) {
  const {profileId} = rootNav();
  const {data, failed} = usePerson({who, of, type}, profileId);
  // pressed here: over what the server said, also when its second answer arrives late
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const busy = useRef(new Set<string>());
  useEffect(() => {
    track('feat', {f: 'person_tv'});
  }, []);

  const on = (c: PersonCredit) => changed[c.key] ?? !!c.inList;
  const onRef = useRef(on);
  onRef.current = on;
  const toggle = useCallback(
    async (c: PersonCredit) => {
      if (!profileId || busy.current.has(c.key)) return;
      busy.current.add(c.key);
      const next = !onRef.current(c);
      setChanged(p => ({...p, [c.key]: next}));
      try {
        await setMyList(profileId, {...c, id: c.imdbId, source: 'stream'} as unknown as HeroItem, next);
        showToast(next ? LIST_ADDED : 'Removed from My List');
        track('feat', {f: next ? 'person_add_tv' : 'person_remove_tv'});
      } catch {
        setChanged(p => ({...p, [c.key]: !next}));
        showToast('That did not work. Try again.');
      }
      busy.current.delete(c.key);
    },
    [profileId],
  );

  const titles = useMemo(() => (data?.credits || []).slice(0, MAX_TITLES), [data]);
  // The first title takes the focus from the waiting line, which goes: Android would give it to the page.
  const first = useRef<{requestTVFocus?: () => void} | null>(null);
  useFocusFallback(first as never);
  const some = titles.length > 0;
  useEffect(() => {
    if (!some) return;
    const t = setTimeout(() => first.current?.requestTVFocus?.(), 80);
    return () => clearTimeout(t);
  }, [some]);

  return (
    <Sheet
      overFilm={overFilm}
      onClose={onClose}
      own={some}
      head={
        <View style={styles.head}>
          <Face name={who.name} uri={data?.photos?.[0]?.url || who.photo} size={64} />
          <View style={styles.headWords}>
            <Text style={styles.name} numberOfLines={2}>
              {data?.name || who.name}
            </Text>
            <Text style={styles.life} numberOfLines={1}>
              {[who.role || who.job, lifeOf(data)].filter(Boolean).join(', ')}
            </Text>
          </View>
        </View>
      }>
      {some ? (
        <FlatList
          data={titles}
          extraData={changed}
          keyExtractor={(c, i) => `${c.key}${i}`}
          contentContainerStyle={sheetStyles.body}
          showsVerticalScrollIndicator={false}
          fadingEdgeLength={LIST_FADE}
          initialNumToRender={9}
          windowSize={7}
          renderItem={({item, index}) => <Title c={item} listed={on(item)} focus={index === 0} first={index ? undefined : first} onPress={toggle} />}
        />
      ) : data || failed ? (
        <>
          <Say>{failed === 'away' ? AWAY : data?.kids ? 'Nothing of theirs fits this profile.' : 'No titles are known yet.'}</Say>
          <Line label="Close" focus onPress={onClose} />
        </>
      ) : (
        <Waiting />
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  wait: {alignSelf: 'flex-start', marginVertical: 14},
  head: {flexDirection: 'row', alignItems: 'center', gap: 14},
  headWords: {flex: 1, minWidth: 0},
  name: {color: colors.text, fontSize: 22, lineHeight: 27, fontWeight: '700'},
  life: {color: colors.textDim, fontSize: 15, lineHeight: 20, marginTop: 2},
  poster: {width: 34, height: 51, borderRadius: 5, overflow: 'hidden', backgroundColor: colors.picture},
  posterPic: {width: 34, height: 51},
});
