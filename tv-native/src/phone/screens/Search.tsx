// The dock's Browse: one field, and under it the ways into the library until something is typed. Then
// one answer: the title or the person that was meant stands first and large, the rest lies under it, and
// what comes later is added below, so nothing on screen moves (../../useSearch.ts, finds.ts).
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Animated, Keyboard, StyleSheet, Text, TextInput, View} from 'react-native';
import {RouteProp, useRoute} from '@react-navigation/native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {api, HeroItem, SearchItem, SearchPerson} from '../../api';
import {useApp} from '../../AppContext';
import {lineOf} from '../../finds';
import {canNavigate} from '../../navLock';
import {useMe} from '../../navSection';
import type {RootStackParamList} from '../../navigation';
import {openItem} from '../../openItem';
import {openPeek} from '../../overlay';
import {playFrom} from '../../playFrom';
import {canAsk, useSearch} from '../../useSearch';
import {useSearchVoice} from '../../useSearchVoice';
import {pushPhone, usePNav} from '../nav';
import {phoneNative} from '../native';
import {openPerson} from '../sheets/PersonSheet';
import {onReselect} from '../tabs';
import Btn, {IconBtn} from '../ui/Btn';
import Bone from '../ui/Bone';
import Empty from '../ui/Empty';
import Field from '../ui/Field';
import Grid, {BoneGrid, Group, GridList} from '../ui/Grid';
import Icon, {IconName} from '../ui/Icon';
import Lead, {BoneLead} from '../ui/Lead';
import {Trouble} from '../ui/Note';
import Pic, {posterArt} from '../ui/Pic';
import Portrait from '../ui/Portrait';
import Shelf from '../ui/Shelf';
import Tap from '../ui/Tap';
import {useTop} from '../ui/Top';
import {colors, FIXED, radius, ramp, size, space, type} from '../theme';

const LOOKED = 4;
const SAY = ['Something funny for the whole family', 'A crime show like Breaking Bad', 'A sad movie set in space'];
const JOB: Record<string, string> = {Acting: 'Actor', Directing: 'Director', Writing: 'Writer', Production: 'Producer'};
const LOUD = {inputRange: [0, 1], outputRange: [0.4, 1]};
const SIZE = {inputRange: [0, 1], outputRange: [0.9, 1.5]};
const words = (i: HeroItem) => lineOf(i as SearchItem, ' · ');
const menu = (i: HeroItem) => openPeek(i);

export default function SearchTab() {
  return <Search />;
}
/** Opened with words, or with the microphone: a link, a name from a person's sheet. */
export function SearchRoute() {
  const {params} = useRoute<RouteProp<RootStackParamList, 'Search'>>();
  return <Search opened given={params?.q} voice={!!params?.voice} />;
}

function Search({opened, given, voice: spoken}: {opened?: boolean; given?: string; voice?: boolean}) {
  const nav = usePNav();
  const {profileId} = useApp();
  const kids = useMe(profileId)?.kids;
  const child = kids?.maxAge != null;
  const insets = useSafeAreaInsets();
  const top = useTop();
  const field = useRef<TextInput>(null);
  const list = useRef<GridList>(null);
  const {q, phase, found, recent, type: ask, remember, forget} = useSearch(profileId);
  const {popular, askable} = useStart(profileId);
  const start = phase === 'start';

  const send = useCallback(
    (text: string, voice = false) => {
      const asked = text.trim();
      if (!asked) return;
      Keyboard.dismiss();
      // (it stands there already, from the typing; a sentence is asked again, as a question)
      if (!voice && phase === 'shown' && !found?.note && asked === found?.q && asked.split(/\s+/).length < 4) return remember(asked);
      ask(text, {sent: true, voice});
    },
    [ask, phase, found, remember],
  );
  const mic = useSearchVoice(nav as never, !!spoken, text => send(text, true));
  const {stop} = mic;
  // (another place of the dock: this page is put away, and stops listening)
  useLayoutEffect(() => stop, [stop]);
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    if (given) sendRef.current(given);
  }, [given]);
  useEffect(
    () =>
      onReselect(t => {
        if (t !== 'browse') return;
        list.current?.scrollToOffset({offset: 0, animated: true});
        field.current?.focus();
      }),
    [],
  );
  // another answer starts at its top
  const shown = found?.q;
  useEffect(() => list.current?.scrollToOffset({offset: 0, animated: false}), [shown, start]);

  // ---- opening things ----
  const kept = useRef(() => {});
  kept.current = () => {
    if (found?.q && !start) remember(found.q);
  };
  const open = useCallback(
    (i: HeroItem) => {
      kept.current();
      openItem(nav, i);
    },
    [nav],
  );
  const lead = found?.finds.lead;
  const episode = found?.finds.episode;
  const play = () => {
    kept.current();
    playFrom(nav as never, profileId, lead!, episode ? {season: episode.season, episode: episode.episode, id: episode.play?.id} : null);
  };
  const page = () => {
    kept.current();
    if (canNavigate(nav as never)) nav.push('Detail', {item: episode ? {...lead!, season: episode.season, episode: episode.episode || undefined} : lead!});
  };
  const choose = () => pushPhone('Pick');

  // ---- the page ----
  const over = insets.top + 10; // where the field stands
  const stale = phase === 'stale';
  const groups = useMemo((): Group[] => {
    if (phase === 'start' || phase === 'waiting' || !found) return [];
    const {finds, tail, films} = found;
    return [
      {key: 'list', items: finds.list},
      ...tail.map((t, n): Group => ({key: `tail${n}`, items: [], head: <Shelf title={t.title} heading={t.person && <Person person={t.person} />} items={t.items} words={t.person && words} onPress={open} onMenu={menu} />})),
      ...(films ? [{key: 'films', items: films.items, head: <Text style={[type.row, s.heading]}>{films.title}</Text>, line: (i: HeroItem) => <Film item={i} onPress={open} />}] : []),
    ];
  }, [phase, found, open]);

  const again = () => send(q, false);
  const note = phase === 'shown' ? found?.note : null;
  const nothing = !lead && !found?.finds.person;
  const said = !nothing ? null : note === 'offline' ? (
    <Empty title="Can't reach Aurora" text="Check your connection, or give it a moment." action={{label: 'Try again', uiId: 'search.retry', onPress: again}} />
  ) : note === 'unreachable' ? (
    <Empty title="The catalogue didn't answer" text="Nothing on this server is called that." action={{label: 'Try again', uiId: 'search.retry', onPress: again}} />
  ) : note === 'short' ? (
    <Empty small text="Keep typing, or press Search to look further." />
  ) : note === 'none' ? (
    <Empty title={`No results for “${found!.q}”`} text="Check the spelling, or try fewer words." other={{label: 'Help me choose', uiId: 'search.choose', onPress: choose}} />
  ) : null;
  const films = found?.films;

  const header = (
    <View style={[{paddingTop: over + size.field + 18}, stale && s.stale]}>
      {mic.on || mic.failed ? <Listening on={mic.on} level={mic.level} says={mic.says} other={mic.other} onOther={mic.switchLang} /> : null}
      {start ? (
        <>
          <View style={s.places} accessibilityRole="tablist">
            <Place label="Movies" uiId="nav.movies" onPress={() => pushPhone('Browse', {kind: 'movie'})} />
            <Place label="Shows" uiId="nav.shows" onPress={() => pushPhone('Browse', {kind: 'show'})} />
            <Place label="Calendar" uiId="nav.calendar" onPress={() => pushPhone('Calendar')} />
          </View>
          {recent.length ? (
            <Lines title="You looked for">
              {recent.slice(0, LOOKED).map(r => (
                <Told key={r} icon="clock" text={r} uiId="search.recent.pick" onPress={() => send(r)} onForget={() => forget(r)} />
              ))}
            </Lines>
          ) : null}
          <Lines title={askable && !child ? 'Or say what you feel like' : 'Not sure?'}>
            {askable && !child ? SAY.map(t => <Told key={t} icon="search" text={t} uiId="search.example" onPress={() => send(t)} />) : null}
            <Told icon="new" text="Help me choose" uiId="search.choose" onPress={choose} />
            {kids ? null : <Told icon="people" text="Choose together" uiId="search.together" onPress={() => pushPhone('GroupPick')} />}
          </Lines>
          {popular.length ? <Shelf title="Popular in this house" items={popular} onPress={open} onMenu={menu} /> : null}
        </>
      ) : phase === 'waiting' ? (
        <>
          <BoneLead />
          <BoneGrid rows={2} />
        </>
      ) : lead ? (
        <Lead key={lead.key || lead.id} item={lead} profileId={profileId} episode={episode} onPlay={play} onOpen={page} />
      ) : found?.finds.person ? (
        <Shelf title={found.finds.person.name} heading={<Person person={found.finds.person} large />} items={found.finds.theirs} words={words} onPress={open} onMenu={menu} />
      ) : null}
    </View>
  );
  const footer =
    phase !== 'shown' ? null : (
      <>
        {films?.state === 'asking' ? <BoneFilms /> : null}
        {films?.state === 'failed' || films?.state === 'busy' ? (
          <Trouble left text={films.state === 'busy' ? 'That was a lot of questions. Try again in a minute.' : 'No answer to that this time.'} uiId="search.retry" onAgain={() => ask(q, {sent: true})} />
        ) : null}
        {note === 'partial' ? <Trouble left text="There may be more: the catalogue didn't answer." uiId="search.retry" onAgain={() => ask(q, {sent: true})} /> : null}
        {said}
      </>
    );
  return (
    <View style={s.root}>
      <Grid listRef={list} groups={groups} words={words} dim={stale} onPress={open} onMenu={menu} onScroll={top.onScroll} header={header} footer={footer} />
      <Animated.View pointerEvents="none" style={[s.shade, {height: over + size.field, opacity: top.moved}]} />
      <Field
        ref={field}
        over
        icon="search"
        left={opened ? <IconBtn icon="back" says="Back" onPress={() => nav.goBack()} style={s.back} /> : undefined}
        value={mic.on ? mic.words : q}
        onChangeText={t => {
          stop();
          ask(t);
        }}
        onSubmitEditing={() => send(q)}
        onClear={() => {
          stop();
          ask('');
          field.current?.focus();
        }}
        uiIdClear="search.clear"
        placeholder={mic.on ? '' : 'Movies, shows, people'}
        accessibilityLabel="Search"
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        right={
          <IconBtn
            icon="mic"
            says={mic.on ? 'Stop listening' : 'Search by voice'}
            uiId="search.voice"
            color={mic.on ? colors.bad : colors.textFaint}
            onPress={() => {
              phoneNative.haptic('tick');
              Keyboard.dismiss();
              mic.press();
            }}
            style={s.mic}
          />
        }
        style={[s.field, {top: over}]}
      />
    </View>
  );
}

/** What stands on the page before a word is typed. */
function useStart(profileId: string) {
  const [popular, setPopular] = useState<HeroItem[]>([]);
  const [askable, setAskable] = useState(false);
  useEffect(() => {
    let on = true;
    api.popular(profileId).then(r => on && setPopular((r.items || []).map(i => ({...i, source: 'downloaded' as const}))), () => {});
    canAsk().then(v => on && setAskable(v));
    return () => {
      on = false;
    };
  }, [profileId]);
  return {popular, askable};
}

const Place = ({label, uiId, onPress}: {label: string; uiId: string; onPress: () => void}) => (
  <Tap uiId={uiId} accessibilityRole="link" accessibilityLabel={label} onPress={onPress} style={s.place}>
    <Text style={s.placeWord} maxFontSizeMultiplier={FIXED}>
      {label}
    </Text>
  </Tap>
);
const Lines = ({title, children}: {title: string; children: React.ReactNode}) => (
  <View style={s.lines}>
    <Text style={[type.small, s.linesName]} accessibilityRole="header">
      {title}
    </Text>
    {children}
  </View>
);
/** Something to look for, in one press. */
const Told = ({icon, text, uiId, onPress, onForget}: {icon: IconName; text: string; uiId: string; onPress: () => void; onForget?: () => void}) => (
  <View style={s.told}>
    <Tap flat uiId={uiId} accessibilityRole="button" accessibilityLabel={text} onPress={onPress} style={s.toldGo}>
      <Icon name={icon} size={20} color={colors.textFaint} />
      <Text style={[type.name, s.toldWords]} numberOfLines={1}>
        {text}
      </Text>
    </Tap>
    {onForget ? <IconBtn icon="close" small says={`Forget ${text}`} uiId="search.recent.forget" color={colors.textFaint} onPress={onForget} style={s.forget} /> : null}
  </View>
);

/** Who was meant, over what they made. */
function Person({person, large}: {person: SearchPerson; large?: boolean}) {
  const job = JOB[person.dept || ''];
  return (
    <Tap uiId="search.person.open" accessibilityRole="button" accessibilityLabel={[person.name, job].filter(Boolean).join(', ')} onPress={() => openPerson({id: person.id, name: person.name, photo: person.photo})} style={s.person}>
      <Portrait name={person.name} photo={person.photo} size={large ? 60 : 46} round />
      <View style={s.personWords}>
        <Text style={large ? s.personLarge : type.row} numberOfLines={2}>
          {person.name}
        </Text>
        {job ? <Text style={type.small}>{job}</Text> : null}
      </View>
    </Tap>
  );
}

/** A film for a sentence: why it fits is worth more than its poster. */
function Film({item, onPress}: {item: HeroItem; onPress: (i: HeroItem) => void}) {
  return (
    <Tap uiId="card.open" give={0.985} accessibilityRole="button" accessibilityLabel={`${item.title}, ${words(item)}`} onPress={() => onPress(item)} onLongPress={() => openPeek(item)} style={s.film}>
      <View style={s.filmPic}>
        <Pic from={posterArt(item)} width={FILM} name={item.title} radius={radius.small} />
      </View>
      <View style={s.filmWords}>
        <Text style={type.name} numberOfLines={2}>
          {item.title}
        </Text>
        <Text style={type.small} numberOfLines={3}>
          {words(item)}
        </Text>
      </View>
    </Tap>
  );
}
const BoneFilms = () => (
  <View importantForAccessibility="no-hide-descendants">
    {[0, 1, 2].map(i => (
      <View key={i} style={s.film}>
        <Bone w={FILM} h={FILM * 1.5} r={radius.small} />
        <View style={s.filmWords}>
          <Bone w="60%" h={18} r={7} />
          <Bone w="90%" h={14} r={6} style={s.boneLine} />
        </View>
      </View>
    ))}
  </View>
);

function Listening({on, level, says, other, onOther}: {on: boolean; level: Animated.Value; says: string; other: string | null; onOther: () => void}) {
  return (
    <View style={s.listening} accessibilityLiveRegion="polite">
      {on ? <Animated.View style={[s.dot, {opacity: level.interpolate(LOUD), transform: [{scale: level.interpolate(SIZE)}]}]} /> : null}
      <Text style={[type.body, s.says]}>{says}</Text>
      {other ? <Btn small label={other} uiId="search.voice.lang" onPress={onOther} /> : null}
    </View>
  );
}

const FILM = 78;
const s = StyleSheet.create({
  root: {flex: 1},
  // (what scrolls is gone before it comes out over the field)
  shade: {position: 'absolute', top: 0, left: 0, right: 0, zIndex: 9, experimental_backgroundImage: ramp.clock},
  field: {position: 'absolute', left: space.page, right: space.page, zIndex: 11},
  back: {marginLeft: -13, marginRight: -8},
  mic: {marginRight: -12, marginLeft: -6},
  stale: {opacity: 0.34},
  places: {flexDirection: 'row', gap: 22, paddingHorizontal: space.page, marginBottom: 14},
  place: {minHeight: size.tap, justifyContent: 'center'},
  placeWord: {...type.sheet, fontSize: 19.5, letterSpacing: -0.47},
  lines: {marginBottom: 22, paddingHorizontal: space.page},
  linesName: {marginBottom: 4, fontWeight: '600'},
  told: {flexDirection: 'row', alignItems: 'center', marginHorizontal: -10},
  toldGo: {flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 10, borderRadius: radius.picture, overflow: 'hidden'},
  toldWords: {flex: 1},
  forget: {marginRight: -3},
  heading: {paddingHorizontal: space.page, marginTop: 6, marginBottom: 14},
  person: {flexDirection: 'row', alignItems: 'center', gap: 13, minHeight: size.tap, marginBottom: 6, flexShrink: 1},
  personWords: {flexShrink: 1},
  personLarge: {...type.page, fontSize: 24.8, lineHeight: 29, letterSpacing: -0.75},
  film: {flexDirection: 'row', alignItems: 'center', gap: 15, paddingHorizontal: space.page, marginBottom: 14},
  filmPic: {width: FILM, height: FILM * 1.5, borderRadius: radius.small, backgroundColor: colors.picture},
  filmWords: {flex: 1, minWidth: 0, gap: 2},
  boneLine: {marginTop: 8},
  listening: {flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: space.page, marginBottom: 10},
  dot: {width: 10, height: 10, borderRadius: 5, backgroundColor: colors.bad},
  says: {flex: 1},
});
