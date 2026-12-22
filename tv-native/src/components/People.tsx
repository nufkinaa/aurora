// Who is in this, and one of them: the panel over a paused film or a title's page. A press on a person
// opens what they made; a press on a title puts it on My List, or takes it off again.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, FlatList, Image, StyleSheet, Text, View} from 'react-native';
import Face from './Face';
import Line from './Line';
import Sheet, {LIST_FADE, Group, Say, sheetStyles} from './Sheet';
import {api, artSrc, HeroItem, ImgSource, LIST_ADDED, PersonCredit, PersonData, XrayData, XrayPerson, XrayQuery} from '../api';
import {useFocusFallback} from '../focus';
import {setMyList} from '../myList';
import {closeOverlay} from '../overlay';
import {rootNav} from '../rootNav';
import {showToast} from '../toast';
import {track} from '../usage';
import theme from '../theme';

const {colors} = theme;
const MAX_CAST = 18;
const MAX_MAKERS = 8;
const MAX_TITLES = 40;

const year = (iso?: string | null) => (iso && /^\d{4}/.test(iso) ? iso.slice(0, 4) : null);
const listOf = (v?: string | string[] | null) => (Array.isArray(v) ? v : v ? String(v).split(/,\s*/) : []);

/** Those who made it, one line each with all they did; an episode's own first. */
export function makersOf(d: XrayData): XrayPerson[] {
  const out: XrayPerson[] = [];
  const add = (p: XrayPerson, job?: string | null) => {
    if (!p.name) return;
    let m = out.find(x => x.name === p.name);
    if (!m) out.push((m = {name: p.name, role: null, photo: null, id: null}));
    if (job && !(m.role || '').split(', ').includes(job)) m.role = m.role ? `${m.role}, ${job}` : job;
    m.photo = m.photo || p.photo;
    m.id = m.id || p.id;
  };
  for (const name of listOf(d.episode?.directors)) add({name}, 'Director');
  for (const name of listOf(d.episode?.writers)) add({name}, 'Writer');
  for (const c of d.crew || []) add(c, c.job || c.role);
  return out;
}

export function PeopleSheet({query, title, onClose}: {query: XrayQuery; title: string; onClose?: () => void}) {
  const [data, setData] = useState<XrayData | null>(null);
  const [failed, setFailed] = useState(false);
  const [person, setPerson] = useState<XrayPerson | null>(null);
  const close = useCallback(() => {
    closeOverlay();
    onClose?.();
  }, [onClose]);
  useEffect(() => {
    track('feat', {f: 'xray_tv'});
    let live = true;
    api.xray(query).then(
      d => live && (d.error ? setFailed(true) : setData(d)),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const ep = data?.episode;
  const guests = ep?.guests || [];
  const cast = data?.anthology && guests.length ? [] : (data?.cast || []).slice(0, MAX_CAST);
  const makers = data ? makersOf(data).slice(0, MAX_MAKERS) : [];
  const nobody = failed || (!!data && !guests.length && !cast.length && !makers.length);
  const first = guests.length ? 'guests' : cast.length ? 'cast' : 'makers';
  const lines = (people: XrayPerson[], of: string) =>
    people.map((p, i) => (
      <Line
        key={`${p.name}${i}`}
        leading={<Face name={p.name} uri={p.photo} />}
        label={p.name}
        sub={p.role || p.job}
        focus={of === first && i === 0}
        onPress={() => setPerson(p)}
      />
    ));
  return (
    <>
      <Sheet title="Who is in this" sub={ep ? `${title}, season ${ep.season}, episode ${ep.episode}` : data?.title || title} onClose={close}>
        {!data && !failed ? <Waiting /> : null}
        {nobody ? (
          <>
            <Say>Nobody is known for this one yet.</Say>
            <Line label="Close" focus onPress={close} />
          </>
        ) : null}
        {guests.length && !data?.anthology ? <Group>In this episode</Group> : null}
        {lines(guests, 'guests')}
        {guests.length && cast.length ? <Group>In the show</Group> : null}
        {lines(cast, 'cast')}
        {makers.length ? <Group>Made by</Group> : null}
        {lines(makers, 'makers')}
      </Sheet>
      {person ? <PersonSheet who={person} of={data?.imdbId || query.imdbId} type={data?.type || query.type} onClose={() => setPerson(null)} /> : null}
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

const DID: Record<string, string> = {directing: 'Directed', creating: 'Created', writing: 'Wrote', producing: 'Produced', music: 'Scored', camera: 'Filmed', editing: 'Edited'};

const Title = React.memo(function Title({c, listed, focus, first, onPress}: {c: PersonCredit; listed: boolean; focus: boolean; first?: React.Ref<unknown>; onPress: (c: PersonCredit) => void}) {
  const pic = artSrc(c.poster, 34).src;
  const did = c.dept === 'acting' ? c.role : DID[c.dept];
  return (
    <Line
      ref={first}
      leading={<View style={styles.poster}>{pic ? <Image source={pic as ImgSource} style={styles.posterPic} resizeMode="cover" fadeDuration={0} /> : null}</View>}
      leadingW={34}
      label={c.title}
      sub={[c.year, did].filter(Boolean).join(', ')}
      value={c.watched ? 'Watched' : null}
      on={listed}
      focus={focus}
      onPress={() => onPress(c)}
    />
  );
});

/** One person and what they made. */
export function PersonSheet({who, of, type, onClose}: {who: XrayPerson; of?: string | null; type?: 'movie' | 'series' | null; onClose: () => void}) {
  const {profileId} = rootNav();
  const [data, setData] = useState<PersonData | null>(null);
  const [failed, setFailed] = useState(false);
  // pressed here: over what the server said, also when its second answer arrives late
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const busy = useRef(new Set<string>());
  useEffect(() => {
    track('feat', {f: 'person_tv'});
    let live = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const ask = (last: boolean) =>
      api.person(who.id || `name:${who.name}`, {of, type, profile: profileId}).then(
        d => {
          if (!live) return;
          if (d.error) return setFailed(true);
          setData(d);
          if (d.partial && !last) again = setTimeout(() => ask(true), 2600); // (some titles were still being looked up)
        },
        () => live && !last && setFailed(true),
      );
    ask(false);
    return () => {
      live = false;
      clearTimeout(again);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const born = year(data?.born);
  const life = born ? (data?.died ? `${born} to ${year(data.died)}` : `Born ${born}`) : null;
  return (
    <Sheet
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
              {[who.role || who.job, life].filter(Boolean).join(', ')}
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
          <Say>{failed ? 'That did not load. Try again in a moment.' : data?.kids ? 'Nothing of theirs fits this profile.' : 'No titles are known yet.'}</Say>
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
