// Recommend a title to people: a press on a name marks it, RIGHT goes to Send, wherever in the list.
// Made for a household of sixty: who this person shares with most lately stands first.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, FlatList, StyleSheet, Text, TextInput, TVFocusGuideView, View} from 'react-native';
import Btn from './Btn';
import Face from './Face';
import Line from './Line';
import Sheet, {LIST_FADE, Group, Say, sheetStyles, Wrong} from './Sheet';
import {api, HouseholdPerson} from '../api';
import {closeOverlay} from '../overlay';
import {rootNav} from '../rootNav';
import {showToast} from '../toast';
import {track} from '../usage';
import {householdChanged} from '../householdLive';
import {
  iso,
  keepPickable,
  lately,
  ltr,
  offeredNote,
  pickable,
  pickerOrder,
  pickerTitle,
  sendLabel,
  sendStatus,
  sendTitle,
  sendToast,
  titleKey,
  titleName,
  titleType,
  togglePick,
  toSend,
  typedNote,
  WORDS,
  TitleLike,
} from '../householdRecs';
import theme from '../theme';

const {colors} = theme;
type Focus = {requestTVFocus?: () => void};
type Entry = {key: string; head?: string; p?: HouseholdPerson; says?: string};

const Person = React.memo(function Person({p, says, on, focus, onPress}: {p: HouseholdPerson; says?: string; on: boolean; focus: boolean; onPress: (p: HouseholdPerson) => void}) {
  return (
    <Line
      uiId="recommend.person"
      leading={<Face name={p.name} uri={p.avatarImage} emoji={p.avatar} color={p.color} />}
      label={ltr(iso(p.name))}
      sub={p.line || says}
      on={on}
      off={!pickable(p)}
      focus={focus}
      onPress={() => onPress(p)}
    />
  );
});

export default function RecommendSheet({title, imdbId}: {title: TitleLike; imdbId?: string | null}) {
  const profileId = rootNav().profileId;
  const key = titleKey(title, imdbId);
  const [people, setPeople] = useState<HouseholdPerson[] | null>(null);
  const [recent, setRecent] = useState<ReadonlyMap<string, number>>(new Map());
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');
  const [noteOn, setNoteOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [send_, setSend] = useState<Focus | null>(null);

  const load = useCallback(() => api.recommendPeople(profileId!, key!, titleType(title)).then(r => r.people || []), [key, profileId, title]);
  useEffect(() => {
    track('feat', {f: 'hhrec-open'});
    if (!profileId || !key) {
      setPeople([]);
      return setError("This title can't be recommended.");
    }
    let live = true;
    Promise.all([
      load(),
      Promise.all([api.household(profileId), api.householdSent(profileId)]).then(([got, sent]) => lately(got.items || [], sent.items || []), () => new Map<string, number>()),
    ]).then(
      ([list, at]) => {
        if (!live) return;
        setRecent(at);
        setPeople(list);
        setNote(n => n || offeredNote(list)); // (what they already have from you, to change)
      },
      e => {
        if (!live) return;
        setPeople([]);
        setError(String(e?.message || 'That did not load. Try again.'));
      },
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileId, key]);

  const rows = useMemo(() => {
    const {near, might, rest} = pickerOrder(people || [], recent);
    const of = (key: string, head: string, list: HouseholdPerson[]): Entry[] => [
      ...(list.length && list.length < (people || []).length ? [{key, head}] : []),
      ...list.map(p => ({key: p.id, p, says: p.might !== undefined && list !== might ? 'Might love it' : undefined})),
    ];
    return [...of('near', 'You and them', near), ...of('might', 'Might love it', might), ...of('all', WORDS.everyone, rest)];
  }, [people, recent]);
  const first = useMemo(() => (rows.find(r => r.p && pickable(r.p)) || rows.find(r => r.p))?.key, [rows]);
  const toggle = useCallback((p: HouseholdPerson) => setPicked(s => togglePick(s, p)), []);
  const to = toSend(picked, people || []);
  const names = (people || []).filter(p => to.includes(p.id)).map(p => p.name);

  const sending = useRef(false);
  const send = async () => {
    const t = sendTitle(title, imdbId);
    if (sending.current || !to.length || !profileId || !t) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const a = await api.recommend(profileId, {to, title: t as Record<string, unknown>, note});
      const said = sendToast(a);
      if (said) {
        track('feat', {f: 'hhrec-send'});
        closeOverlay();
        showToast(ltr(said));
        return householdChanged();
      }
      // nothing went: say why, and read again who can still be picked
      setError(ltr(sendStatus(a)));
      const list = await load().catch(() => people || []);
      setPeople(list);
      setPicked(s => keepPickable(s, list));
    } catch (e) {
      setError(String((e as Error)?.message || 'That did not work. Try again.'));
    }
    sending.current = false;
    setBusy(false);
  };

  if (!rows.length)
    return (
      <Sheet title={pickerTitle(iso(titleName(title)))} onClose={closeOverlay}>
        {people ? <Say>{error || 'There is nobody else here yet.'}</Say> : <ActivityIndicator color={colors.text} style={styles.wait} />}
        <Line label="Close" focus onPress={closeOverlay} />
      </Sheet>
    );
  return (
    <Sheet title={pickerTitle(iso(titleName(title)))} width={630} own onClose={closeOverlay}>
      <View style={styles.sides}>
        <FlatList
          data={rows}
          extraData={picked}
          keyExtractor={r => r.key}
          style={styles.people}
          contentContainerStyle={sheetStyles.body}
          showsVerticalScrollIndicator={false}
          fadingEdgeLength={LIST_FADE}
          initialNumToRender={10}
          windowSize={9}
          renderItem={({item: r}) => (r.p ? <Person p={r.p} says={r.says} on={picked.has(r.p.id)} focus={r.key === first} onPress={toggle} /> : <Group>{r.head!}</Group>)}
        />
        <TVFocusGuideView style={styles.send} destinations={send_ ? [send_ as never] : undefined}>
          <TextInput
            style={[sheetStyles.input, noteOn && sheetStyles.inputOn, styles.note]}
            multiline
            numberOfLines={2}
            value={note}
            onChangeText={v => setNote(typedNote(v))}
            placeholder={WORDS.notePlaceholder}
            placeholderTextColor={colors.textDim}
            submitBehavior="blurAndSubmit"
            // (left to Android, the field's blur gives focus to the page under the panel)
            onSubmitEditing={() => setTimeout(() => send_?.requestTVFocus?.(), 0)}
            onFocus={() => setNoteOn(true)}
            onBlur={() => setNoteOn(false)}
          />
          <Btn wide ref={setSend as never} uiId="recommend.send" primary={to.length > 0} dim={!to.length} busy={busy} label={sendLabel(names)} onPress={send} />
          {error ? <Wrong>{error}</Wrong> : to.length ? null : <Text style={styles.hint}>{WORDS.pickerLine}</Text>}
        </TVFocusGuideView>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  wait: {alignSelf: 'flex-start', marginVertical: 14},
  sides: {flexDirection: 'row', flexShrink: 1, gap: 28},
  people: {width: 344, flexGrow: 0},
  send: {flex: 1, gap: 12, paddingTop: 8, paddingRight: 13},
  note: {minHeight: 78, textAlignVertical: 'top'},
  hint: {color: colors.textDim, fontSize: 15, lineHeight: 21},
});
