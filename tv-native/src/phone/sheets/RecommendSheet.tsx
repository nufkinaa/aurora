// Share a title: its link first, then the people here, those one shares with most lately on top
// (../../title/share.ts). A press marks somebody; the note and Send stay in view.
import React, {memo, useCallback, useMemo, useRef, useState} from 'react';
import {FlatList, NativeModules, Share, StyleSheet, Text, TurboModuleRegistry, View, useWindowDimensions} from 'react-native';
import {getBaseUrl, HouseholdPerson} from '../../api';
import {iso, pickable, sendLabel, titleName, TitleLike} from '../../householdRecs';
import {closeOverlay} from '../../overlay';
import {Entry, MANY, useShare} from '../../title/share';
import {showToast} from '../../toast';
import {shareLink} from '../linkParse';
import {phoneNative} from '../native';
import Bone from '../ui/Bone';
import Btn from '../ui/Btn';
import Face from '../ui/Face';
import Field from '../ui/Field';
import Icon, {IconName} from '../ui/Icon';
import Sheet from '../ui/Sheet';
import Tap from '../ui/Tap';
import {colors, DISABLED, radius, size, type} from '../theme';
import Hand, {Closer} from './Hand';

const START = {start: 0, end: 0};
type Clip = {setString(text: string): void};
const clip = () => (TurboModuleRegistry.get('Clipboard') as unknown as Clip | null) || (NativeModules as {Clipboard?: Clip}).Clipboard;
const plain = (v: string) =>
  v
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

export default function RecommendSheet({title, imdbId}: {title: TitleLike; imdbId?: string | null}) {
  const hand: Closer = useRef(null);
  const {people, rows, picked, toggle, note, write, error, busy, send, names} = useShare(title, imdbId, () => hand.current?.());
  const {height} = useWindowDimensions();
  const [find, setFind] = useState('');
  const [writing, setWriting] = useState(false);
  const many = (people || []).length >= MANY;
  const name = titleName(title);
  const link = shareLink(getBaseUrl(), {...title, id: title.showId || title.id, type: title.showId ? 'show' : title.type, imdbId: imdbId || title.imdbId});

  const shown = useMemo<Entry[]>(() => {
    const q = plain(find);
    if (!q) return rows;
    const hit = rows.filter(r => r.p && plain(r.p.name).includes(q));
    return [...hit.filter(r => plain(r.p!.name).startsWith(q)), ...hit.filter(r => !plain(r.p!.name).startsWith(q))];
  }, [rows, find]);
  const mark = useCallback(
    (p: HouseholdPerson) => {
      phoneNative.haptic('tick');
      toggle(p);
      setFind(''); // (found by name: the field is ready for the next one)
    },
    [toggle],
  );
  const copy = () => {
    clip()?.setString(link!);
    showToast('Link copied');
    hand.current?.();
  };
  const elsewhere = () => hand.current?.(() => Share.share({message: `${name}\n${link}`}).catch(() => {}));

  return (
    <Sheet
      title={`Share ${iso(name)}`}
      scroll={false}
      pad={0}
      onClose={closeOverlay}
      footer={
        people?.length ? (
          <>
            {error ? <Text style={[type.small, s.error]}>{error}</Text> : null}
            <View style={s.foot}>
              <Field
                value={note}
                onChangeText={write}
                placeholder="Add a note"
                accessibilityLabel="Add a note"
                returnKeyType="done"
                // (the button beside it grows: a long note shows its beginning, not its end)
                selection={writing ? undefined : START}
                onFocus={() => setWriting(true)}
                onBlur={() => setWriting(false)}
                style={s.note}
              />
              <Btn primary label={sendLabel(names)} uiId="recommend.send" busy={busy} disabled={!names.length} onPress={send} style={s.send} />
            </View>
          </>
        ) : null
      }>
      <Hand to={hand} />
      {many ? <Field icon="search" value={find} onChangeText={setFind} onClear={() => setFind('')} uiIdClear="recommend.clear" placeholder="Find someone" accessibilityLabel="Find someone" autoCorrect={false} style={s.find} /> : null}
      <FlatList
        data={shown}
        extraData={picked}
        keyExtractor={r => r.key}
        // (many people: the sheet keeps its height while one types)
        style={many ? {height: height * 0.62} : s.list}
        contentContainerStyle={s.in}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        initialNumToRender={12}
        windowSize={7}
        ListHeaderComponent={
          find || !link ? null : (
            <>
              <Way icon="link" label="Copy link" uiId="recommend.link" onPress={copy} />
              <Way icon="share" label="Send with another app" uiId="recommend.app" onPress={elsewhere} />
            </>
          )
        }
        ListEmptyComponent={
          people ? (
            <Text style={[type.body, s.none]}>{find ? `Nobody called \u201c${find.trim()}\u201d` : error || 'There is nobody else here yet.'}</Text>
          ) : (
            <Waiting />
          )
        }
        renderItem={({item: r}) => (r.p ? <One p={r.p} line={r.line} on={picked.has(r.p.id)} onPress={mark} /> : <Text style={[type.small, s.head]}>{r.head}</Text>)}
      />
    </Sheet>
  );
}

/** The people while they are on their way. */
export const Waiting = () => (
  <>
    {[0, 1, 2, 3].map(i => (
      <View key={i} style={s.person}>
        <Bone w={42} h={42} />
        <Bone w={130} h={16} r={6} />
      </View>
    ))}
  </>
);

/** A way that asks for nobody here. */
export const Way = ({icon, label, uiId, onPress}: {icon: IconName; label: string; uiId: string; onPress: () => void}) => (
  <Tap flat uiId={uiId} hitSlop={0} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={s.person}>
    <View style={s.mark}>
      <Icon name={icon} size={21} color={colors.text} />
    </View>
    <Text style={[type.name, s.words]}>{label}</Text>
  </Tap>
);

export const One = memo(function One({p, line, on, uiId = 'recommend.person', onPress}: {p: HouseholdPerson; line?: string | null; on: boolean; uiId?: string; onPress: (p: HouseholdPerson) => void}) {
  const can = pickable(p);
  return (
    <Tap
      flat
      uiId={uiId}
      hitSlop={0}
      disabled={!can}
      accessibilityRole="checkbox"
      accessibilityState={{checked: on, disabled: !can}}
      accessibilityLabel={[p.name, line].filter(Boolean).join(', ')}
      onPress={() => onPress(p)}
      style={[s.person, !can && s.off]}>
      <Face who={{...p, avatar: p.avatar || undefined, color: p.color || undefined}} />
      <View style={s.words}>
        <Text style={type.name} numberOfLines={1}>
          {p.name}
        </Text>
        {line ? <Text style={type.small}>{line}</Text> : null}
      </View>
      <View style={[s.tick, on && s.ticked]}>{on ? <Icon name="check" size={17} color={colors.onPrimary} /> : null}</View>
    </Tap>
  );
});

const s = StyleSheet.create({
  find: {marginHorizontal: 20, marginTop: 4, marginBottom: 6},
  list: {flexGrow: 0, flexShrink: 1},
  in: {paddingHorizontal: 20, paddingBottom: 10},
  person: {flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 58, paddingVertical: 7},
  words: {flex: 1, minWidth: 0},
  off: {opacity: DISABLED},
  mark: {width: 42, height: 42, borderRadius: radius.picture, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.fill},
  tick: {width: 27, height: 27, borderRadius: 14, borderWidth: 1.5, borderColor: 'rgba(226,222,255,0.3)', alignItems: 'center', justifyContent: 'center'},
  ticked: {backgroundColor: colors.primary, borderColor: colors.primary},
  head: {marginTop: 14, marginBottom: 2},
  none: {paddingVertical: 18},
  error: {color: colors.star, marginBottom: 8},
  foot: {flexDirection: 'row', gap: 10, alignItems: 'center'},
  note: {flex: 1, minWidth: 0},
  send: {minHeight: size.field, paddingHorizontal: 18, maxWidth: '55%'},
});
