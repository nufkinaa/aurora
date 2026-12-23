// Search: one answer. The title or the person that was meant stands first and large, the rest lies
// under it, and what comes later is added below: nothing that is on screen moves (finds.ts,
// useSearch.ts). Before a word is typed: what was looked for, a few things to say, what others watch.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Animated, Keyboard, StyleSheet, Text, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Face from '../components/Face';
import Field from '../components/Field';
import Focusable from '../components/Focusable';
import Grid, {GridHandle, GridWaiting} from '../components/Grid';
import Lead, {LEAD_H} from '../components/Lead';
import Line from '../components/Line';
import NavRail from '../components/NavRail';
import {PersonSheet} from '../components/People';
import Skeleton from '../components/Skeleton';
import {Empty, ErrorState} from '../components/States';
import {api, HeroItem, SearchPerson} from '../api';
import {useApp} from '../AppContext';
import {lineOf} from '../finds';
import {noteOwnFocusMove, useFocusFallback} from '../focus';
import {canNavigate} from '../navLock';
import {titleParams} from '../pageAhead';
import {goSection, useMe} from '../navSection';
import {RootStackParamList} from '../navigation';
import {playFrom} from '../playFrom';
import theme from '../theme';
import {useRouteShown} from '../useRouteShown';
import {canAsk, useSearch} from '../useSearch';
import {useSearchVoice} from '../useSearchVoice';

const {colors, fontSize, radius, spacing} = theme;
const FIELD_H = 27 + 54 + 18;
const VOICE_H = 220;
const PERSON_H = 106;
const RECENT = 4;
const SAY = ['Something funny for the whole family', 'A crime show like Breaking Bad', 'A sad movie set in space'];
const startH = (lines: number) => 34 + lines * 52 + 16;
const JOB: Record<string, string> = {Acting: 'Actor', Directing: 'Director', Writing: 'Writer', Production: 'Producer'};
const LOUD = {inputRange: [0, 1], outputRange: [0.45, 1]};
const SIZE = {inputRange: [0, 1], outputRange: [1, 1.6]};
type Node = {requestTVFocus?: () => void} | null;

export default function Search({navigation, route}: NativeStackScreenProps<RootStackParamList, 'Search'>) {
  const {profileId} = useApp();
  const child = useMe(profileId)?.kids?.maxAge != null;
  const {q, phase, found, recent, type, remember, forget} = useSearch(profileId);
  const [popular, setPopular] = useState<HeroItem[] | null>(null);
  useRouteShown(popular !== null);
  useEffect(() => {
    let on = true;
    setPopular(null);
    api.popular(profileId).then(
      r => on && setPopular((r.items || []).map(i => ({...i, source: 'downloaded' as const}))),
      () => on && setPopular([]),
    );
    return () => {
      on = false;
    };
  }, [profileId]);
  const [askable, setAskable] = useState(false);
  useEffect(() => {
    canAsk().then(setAskable);
  }, []);

  // ---- the focus ----
  const grid = useRef<GridHandle>(null);
  const mic = useRef<Node>(null);
  const best = useRef<Node>(null);
  // (a guess can give way to the title itself while the focus is on its Play)
  const spare = useMemo(
    () => ({
      get current(): Node {
        return best.current || mic.current;
      },
    }),
    [],
  );
  useFocusFallback(spare as React.RefObject<Node>);
  // What was sent off (OK, a line of the page, the microphone) lands on its answer. The microphone
  // holds the focus meanwhile: the field would open the keyboard again. Who leaves it is somewhere else by now.
  const jump = useRef(false);
  const micFocus = useCallback((on: boolean) => {
    if (!on) jump.current = false;
  }, []);
  const finds = found?.finds;
  const something = !!found && (!!finds?.lead || !!finds?.person || !!finds?.list.length || !!found.tail.length || !!found.films?.items.length);
  const land = useCallback(() => {
    jump.current = false;
    noteOwnFocusMove();
    if (best.current) best.current.requestTVFocus?.();
    else grid.current?.top();
  }, []);
  // (opened with the microphone or with words: no keyboard)
  const ready = useRef(!!route.params?.voice || !!route.params?.q).current;
  const voice = useSearchVoice(navigation, !!route.params?.voice, text => send(text, true));
  const speaking = voice.on || voice.failed;
  const {on: listening, stop: hush} = voice;
  const [person, setPerson] = useState<SearchPerson | null>(null);
  const closePerson = useCallback(() => setPerson(null), []);
  useEffect(closePerson, [closePerson, speaking]);
  const shown = useRef('');
  shown.current = phase === 'shown' && !speaking && something && !found!.note ? found!.q : '';
  const send = useCallback(
    (text: string, spoken = false) => {
      const words = text.trim();
      if (!words) return;
      hush(); // (what it says stands where the answer goes, and a person's sheet would lie over it)
      closePerson();
      if (!spoken && words === shown.current && words.split(/\s+/).length < 4) {
        remember(words);
        return land(); // (it stands there already, from the typing)
      }
      jump.current = true;
      noteOwnFocusMove();
      mic.current?.requestTVFocus?.();
      type(text, {sent: true, voice: spoken});
    },
    [type, remember, land, hush, closePerson],
  );
  useEffect(() => {
    if (jump.current && phase === 'shown' && something) land();
  }, [phase, something, land]);

  // The remote's microphone key, pressed while somebody types: the keyboard would stay, over the words and their answer.
  const inField = useRef(false);
  useEffect(() => {
    if (!listening || !inField.current) return;
    Keyboard.dismiss();
    noteOwnFocusMove();
    mic.current?.requestTVFocus?.();
  }, [listening]);

  // ---- the TV's own search ----
  const openedWith = route.params?.q;
  useEffect(() => {
    if (openedWith == null) return;
    navigation.setParams({q: undefined});
    // (on a TV those words were mostly spoken: tidied like the microphone's)
    if (!openedWith) return;
    Keyboard.dismiss(); // (it may be open here already, over the answer)
    send(openedWith, true);
  }, [openedWith, navigation, send]);

  // ---- opening things ----
  const asked = found?.q || '';
  const keep = useCallback(() => {
    if (asked) remember(asked);
  }, [asked, remember]);
  const open = useCallback(
    (item: HeroItem) => {
      if (!canNavigate(navigation)) return;
      keep();
      navigation.push('Detail', titleParams(item));
    },
    [navigation, keep],
  );
  const play = () => {
    if (!finds?.lead) return;
    keep();
    const e = finds.episode;
    playFrom(navigation, profileId, finds.lead, e ? {season: e.season, episode: e.episode, id: e.play?.id} : null);
  };
  const choose = () => goSection(navigation, 'search', 'ai');

  // ---- the page ----
  const toStart = useCallback((on: boolean) => on && grid.current?.start(), []);
  const start = phase === 'start';
  const say = askable && !child ? SAY : [];
  const looked = recent.slice(0, RECENT);
  const groups = useMemo(() => {
    if (speaking) return [];
    if (start) return [{title: 'Popular in this house', items: popular || []}];
    if (!found) return [];
    const {finds: f, tail, films} = found;
    return [{items: [...f.theirs, ...f.list]}, ...tail, ...(films?.items.length ? [films] : [])];
  }, [speaking, start, popular, found]);
  const headH = FIELD_H + (speaking ? VOICE_H : start ? startH(Math.max(looked.length && looked.length + 1, say.length + 1)) : phase === 'waiting' || finds?.lead ? LEAD_H : finds?.person ? PERSON_H : 0);

  const head = (
    <>
      <View style={styles.field}>
        <Field
          value={voice.on ? voice.words : q}
          onChangeText={t => {
            voice.stop();
            jump.current = false;
            type(t);
          }}
          onSubmitEditing={e => send(e.nativeEvent.text)} // (its last words may not be drawn yet)
          onFocus={() => (inField.current = true)}
          onBlur={() => (inField.current = false)}
          autoFocus={!ready}
          returnKeyType="search"
          autoCorrect={false}
          placeholder="Movies, shows, people"
          style={styles.input}
        />
        <Btn uiId="search.voice" ref={mic} icon={voice.on ? 'close' : 'mic'} label={voice.on ? 'Stop' : 'Speak'} hasTVPreferredFocus={ready} onPress={voice.press} onFocusChange={micFocus} />
      </View>
      {speaking ? (
        <View style={styles.voice}>
          <Text style={[styles.words, !voice.words && styles.quiet]} numberOfLines={2}>
            {voice.words || voice.says}
          </Text>
          <View style={styles.says}>
            {voice.on ? <Animated.View style={[styles.level, {opacity: voice.level.interpolate(LOUD), transform: [{scale: voice.level.interpolate(SIZE)}]}]} /> : null}
            {voice.words ? <Text style={styles.small}>{voice.says}</Text> : null}
            {voice.other ? <Btn uiId="search.voice.lang" small label={voice.other} edgeLeft onPress={voice.switchLang} /> : null}
          </View>
        </View>
      ) : start ? (
        <View style={styles.start}>
          {looked.length ? (
            <View style={styles.column}>
              <Text style={styles.heading}>You looked for</Text>
              {looked.map(r => (
                <Line key={r} edgeLeft icon="clock" label={r} uiId="search.recent.pick" onPress={() => send(r)} />
              ))}
              <Line edgeLeft icon="close" label="Forget these" uiId="search.recent.forget" onPress={() => forget()} />
            </View>
          ) : null}
          <View style={styles.column}>
            <Text style={styles.heading}>{say.length ? 'Or say what you feel like' : 'Not sure?'}</Text>
            {say.map(s => (
              <Line key={s} edgeLeft={!looked.length} icon="search" label={s} uiId="search.example" onPress={() => send(s)} />
            ))}
            <Line edgeLeft={!looked.length} icon="sparkle" label="Help me choose" uiId="search.choose" onPress={choose} />
          </View>
        </View>
      ) : phase === 'waiting' ? (
        <View style={styles.ghost}>
          <Skeleton width={300} height={169} round={radius.l} />
          <Skeleton width={260} height={28} round={radius.s} />
        </View>
      ) : finds?.lead ? (
        <Lead key={finds.lead.key || finds.lead.id} item={finds.lead} episode={finds.episode} profileId={profileId} dim={phase === 'stale'} playRef={best} onPlay={play} onFocusChange={toStart} />
      ) : finds?.person ? (
        <Person person={finds.person} pressRef={best} onPress={() => setPerson(finds.person)} />
      ) : null}
    </>
  );

  const again = () => send(q, found?.voice);
  const note = phase === 'shown' ? found?.note : null;
  const films = found?.films;
  const nothing = !finds?.lead && !finds?.person;
  const claims = !!found?.sent && jump.current; // (who has gone back to the field is left there)
  const empty = speaking || start ? null : phase === 'waiting' ? (
    <GridWaiting />
  ) : note === 'offline' ? (
    <ErrorState message="Can't reach Aurora" detail="Check your connection, or give it a moment." claimFocus={claims} onAction={again} />
  ) : note === 'unreachable' && nothing ? (
    <ErrorState message="The catalogue didn't answer" detail="Nothing on this server is called that." claimFocus={claims} onAction={again} />
  ) : note === 'none' && nothing ? (
    <Empty message={`No results for “${asked}”`} detail="Check the spelling, or try fewer words." actionLabel="Help me choose" claimFocus={claims} onAction={choose} />
  ) : note === 'short' && nothing ? (
    <Text style={styles.note}>Keep typing, or press OK to look further.</Text>
  ) : null;
  const foot =
    phase !== 'shown' || speaking ? null : films?.state === 'asking' ? (
      <>
        <Text style={styles.title}>{films.title}</Text>
        <GridWaiting />
      </>
    ) : films && !films.items.length ? (
      <View style={styles.foot}>
        <Text style={styles.small}>{films.state === 'busy' ? 'That was a lot of questions. Try again in a minute.' : 'No answer to that this time.'}</Text>
        <Btn uiId="search.retry" small label="Try again" edgeLeft onPress={again} />
      </View>
    ) : note === 'partial' ? (
      <View style={styles.foot}>
        <Text style={styles.small}>There may be more: the catalogue didn't answer.</Text>
        <Btn uiId="search.retry" small label="Try again" edgeLeft onPress={again} />
      </View>
    ) : null;

  return (
    <View style={styles.root}>
      <Grid
        ref={grid}
        head={head}
        headH={headH}
        groups={groups}
        empty={empty}
        foot={foot}
        dim={phase === 'stale'}
        claim={false}
        markOf={start ? undefined : lineOf}
        onOpen={open}
      />
      <NavRail active="search" disabled={!!person} />
      {person ? <PersonSheet who={{id: person.id, name: person.name, photo: person.photo}} onClose={closePerson} /> : null}
    </View>
  );
}

function Person({person, pressRef, onPress}: {person: SearchPerson; pressRef: React.Ref<Node>; onPress: () => void}) {
  const job = JOB[person.dept || ''];
  return (
    <View style={styles.person}>
      <Focusable
        ref={pressRef as never}
        noScale
        edgeLeft
        uiId="search.person.open"
        accessibilityLabel={[person.name, job].filter(Boolean).join(', ')}
        onPress={onPress}
        style={styles.who}
        invert={ink => (
          <>
            <Text style={[styles.personName, {color: ink}]} numberOfLines={1}>
              {person.name}
            </Text>
            {job ? <Text style={[styles.job, {color: ink === colors.bg ? '#4b4960' : colors.textDim}]}>{job}</Text> : null}
          </>
        )}
      />
      <View style={styles.face} pointerEvents="none">
        <Face name={person.name} uri={person.photo} size={72} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  field: {height: FIELD_H, flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 27, paddingBottom: 18, paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX},
  input: {flex: 1, height: 54, borderRadius: 16, fontSize: 20, paddingVertical: 0, paddingHorizontal: 18},
  start: {flexDirection: 'row', gap: 48, paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX},
  column: {flex: 1, minWidth: 0, maxWidth: 390, gap: 2},
  heading: {height: 32, color: colors.text, fontSize: fontSize.row, lineHeight: 26, fontWeight: '700', letterSpacing: -0.3},
  voice: {height: VOICE_H, justifyContent: 'center', gap: 16, paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX, paddingBottom: 30},
  words: {color: colors.text, fontSize: 36, lineHeight: 44, fontWeight: '700', letterSpacing: -1},
  quiet: {color: colors.textDim},
  says: {flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 38},
  level: {width: 14, height: 14, borderRadius: 7, backgroundColor: colors.accent},
  small: {color: colors.textDim, fontSize: 16, lineHeight: 22, fontWeight: '600'},
  ghost: {height: LEAD_H, flexDirection: 'row', gap: 26, paddingLeft: spacing.contentLeft, paddingTop: 16},
  person: {height: PERSON_H, paddingLeft: spacing.contentLeft - 8},
  who: {alignSelf: 'flex-start', height: 88, justifyContent: 'center', borderRadius: 44, paddingLeft: 92, paddingRight: 28},
  face: {position: 'absolute', left: spacing.contentLeft, top: 8},
  personName: {fontSize: fontSize.title, lineHeight: 33, fontWeight: '700', letterSpacing: -0.6},
  job: {fontSize: 16, lineHeight: 21, fontWeight: '600'},
  title: {height: 56, paddingTop: 14, paddingLeft: spacing.contentLeft, color: colors.text, fontSize: fontSize.row, lineHeight: 26, fontWeight: '700', letterSpacing: -0.3},
  note: {color: colors.textDim, fontSize: 17, lineHeight: 24, paddingLeft: spacing.contentLeft, paddingTop: 12},
  foot: {flexDirection: 'row', alignItems: 'center', gap: 16, paddingLeft: spacing.contentLeft, paddingVertical: spacing.lg},
});
