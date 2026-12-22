// Recommend a title to people: a press on a name marks it, RIGHT goes to Send, wherever in the list.
// Made for a household of sixty: who this person shares with most lately stands first.
import React, {useMemo, useState} from 'react';
import {ActivityIndicator, FlatList, StyleSheet, Text, TextInput, TVFocusGuideView, View} from 'react-native';
import Btn from './Btn';
import Face from './Face';
import Line from './Line';
import Sheet, {LIST_FADE, Group, Say, sheetStyles, Wrong} from './Sheet';
import type {HouseholdPerson} from '../api';
import {closeOverlay} from '../overlay';
import {iso, ltr, pickable, pickerTitle, sendLabel, titleName, WORDS, TitleLike} from '../householdRecs';
import {useShare} from '../title/share';
import theme from '../theme';

const {colors} = theme;
type Focus = {requestTVFocus?: () => void};

const Person = React.memo(function Person({p, line, on, focus, onPress}: {p: HouseholdPerson; line?: string | null; on: boolean; focus: boolean; onPress: (p: HouseholdPerson) => void}) {
  return (
    <Line
      uiId="recommend.person"
      leading={<Face name={p.name} uri={p.avatarImage} emoji={p.avatar} color={p.color} />}
      label={ltr(iso(p.name))}
      sub={line}
      on={on}
      off={!pickable(p)}
      focus={focus}
      onPress={() => onPress(p)}
    />
  );
});

export default function RecommendSheet({title, imdbId}: {title: TitleLike; imdbId?: string | null}) {
  const {people, rows, picked, toggle, note, write, error, busy, send, names} = useShare(title, imdbId, closeOverlay);
  const [noteOn, setNoteOn] = useState(false);
  const [send_, setSend] = useState<Focus | null>(null);
  const first = useMemo(() => (rows.find(r => r.p && pickable(r.p)) || rows.find(r => r.p))?.key, [rows]);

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
          renderItem={({item: r}) => (r.p ? <Person p={r.p} line={r.line} on={picked.has(r.p.id)} focus={r.key === first} onPress={toggle} /> : <Group>{r.head!}</Group>)}
        />
        <TVFocusGuideView style={styles.send} destinations={send_ ? [send_ as never] : undefined}>
          <TextInput
            style={[sheetStyles.input, noteOn && sheetStyles.inputOn, styles.note]}
            multiline
            numberOfLines={2}
            value={note}
            onChangeText={write}
            placeholder={WORDS.notePlaceholder}
            placeholderTextColor={colors.textDim}
            submitBehavior="blurAndSubmit"
            // (left to Android, the field's blur gives focus to the page under the panel)
            onSubmitEditing={() => setTimeout(() => send_?.requestTVFocus?.(), 0)}
            onFocus={() => setNoteOn(true)}
            onBlur={() => setNoteOn(false)}
          />
          <Btn wide ref={setSend as never} uiId="recommend.send" primary={names.length > 0} dim={!names.length} busy={busy} label={sendLabel(names)} onPress={send} />
          {error ? <Wrong>{error}</Wrong> : names.length ? null : <Text style={styles.hint}>{WORDS.pickerLine}</Text>}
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
