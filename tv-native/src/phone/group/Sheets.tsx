// The two sheets of "Choose together": somebody else's code, and a title one wants in.
import React, {useEffect, useRef, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {codeOk, GroupSearchHit, tidyCode} from '../../groupPick';
import {groupApi} from '../../groupPickApi';
import {resolvePartyRoute} from '../../party';
import {NOBODY, wrongOf} from '../../useGroup';
import {phoneNative} from '../native';
import Field, {CODE_KEYS} from '../ui/Field';
import Icon from '../ui/Icon';
import Pic from '../ui/Pic';
import Sheet, {useCloseSheet, useFirstField} from '../ui/Sheet';
import Tap from '../ui/Tap';
import {colors, DISABLED, radius, type} from '../theme';

type Party = NonNullable<Awaited<ReturnType<typeof resolvePartyRoute>>> & {party: string};
type CodeProps = {join: (code: string) => Promise<string | null>; onParty: (p: Party) => void};
export const CodeSheet = ({onClose, ...rest}: CodeProps & {onClose: () => void}) => (
  <Sheet title="Type their code" sub="The four letters on the other screen." onClose={onClose}>
    <Code {...rest} />
  </Sheet>
);
function Code({join, onParty}: CodeProps) {
  const close = useCloseSheet();
  const field = useFirstField();
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState('');
  const asking = useRef(false);
  const typed = useRef('');
  const go = async (code: string) => {
    if (asking.current || !codeOk(code)) return;
    asking.current = true;
    const no = await join(code);
    // (a film that is running has a code too)
    const party = no === NOBODY ? await resolvePartyRoute(code) : null;
    asking.current = false;
    // (put right while the first one was asked about: its answer is not about what stands there now)
    if (no && typed.current !== code) return void go(typed.current);
    if (party) return close(() => onParty({...party, party: code}));
    if (no) return setWrong(no);
    phoneNative.haptic('confirm');
    close();
  };
  return (
    <Field
      ref={field}
      value={text}
      error={wrong}
      accessibilityLabel="Code"
      placeholder="K7MQ"
      {...CODE_KEYS}
      maxLength={4}
      returnKeyType="go"
      style={s.code}
      onChangeText={v => {
        const code = (typed.current = tidyCode(v));
        setText(code);
        setWrong('');
        if (code.length === 4) go(code);
      }}
      onSubmitEditing={() => go(text)}
    />
  );
}

const ASK_MS = 220;
export function AddSheet({code, onAdded, onClose}: {code: string; onAdded: () => void; onClose: () => void}) {
  const field = useFirstField();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{of: string; hits: GroupSearchHit[]} | null>(null);
  const [mine, setMine] = useState<string[]>([]);
  // (said on the sheet: a toast would stand behind it)
  const [wrong, setWrong] = useState('');
  useEffect(() => {
    const of = q.trim();
    setWrong('');
    if (!of) return setFound(null);
    let on = true;
    const t = setTimeout(() => groupApi.search(code, of).then(r => on && setFound({of, hits: r.results}), e => on && (setFound(null), setWrong(wrongOf(e)))), ASK_MS);
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [q, code]);
  const add = async (h: GroupSearchHit) => {
    phoneNative.haptic('tick');
    setMine(l => [...l, h.key]);
    setWrong('');
    try {
      await groupApi.add(code, {id: h.id, imdbId: h.imdbId, type: h.type, title: h.title, year: h.year, poster: h.poster});
      onAdded();
    } catch (e) {
      setMine(l => l.filter(k => k !== h.key));
      setWrong(wrongOf(e));
    }
  };
  return (
    <Sheet title="Add a title" sub="It counts as your yes." onClose={onClose}>
      <Field ref={field} icon="search" value={q} error={wrong} onChangeText={setQ} onClear={() => setQ('')} placeholder="A movie or a show" autoCorrect={false} returnKeyType="search" style={s.field} />
      <View style={s.list}>
        {found?.hits.map(h => {
          const isIn = h.inDeck || mine.includes(h.key);
          return (
            <Tap key={h.key} flat disabled={isIn} onPress={() => add(h)} accessibilityRole="button" accessibilityLabel={`${h.title}, ${isIn ? 'in' : 'add'}`} style={[s.hit, isIn && s.isIn]}>
              <View style={s.pic}>
                <Pic from={[h.poster]} width={38} radius={radius.mark} />
              </View>
              <View style={s.words}>
                <Text style={type.name} numberOfLines={2}>
                  {h.title}
                </Text>
                <Text style={type.small}>{[h.year, h.type === 'show' ? 'Show' : 'Movie'].filter(Boolean).join(' · ')}</Text>
              </View>
              {isIn ? <Icon name="check" size={20} color={colors.good} /> : <Text style={[type.buttonSmall, s.add]}>Add</Text>}
            </Tap>
          );
        })}
        {found && !found.hits.length ? <Text style={[type.body, s.none]}>{`Nothing called \u201c${found.of}\u201d.`}</Text> : null}
      </View>
    </Sheet>
  );
}

const s = StyleSheet.create({
  code: {marginTop: 14, marginBottom: 8},
  field: {marginTop: 14},
  list: {minHeight: 280, marginTop: 8},
  hit: {flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 76, borderBottomWidth: 1, borderBottomColor: colors.line},
  isIn: {opacity: DISABLED + 0.2},
  pic: {width: 38, height: 57, borderRadius: radius.mark, backgroundColor: colors.picture},
  words: {flex: 1, minWidth: 0},
  add: {color: colors.textDim},
  none: {paddingVertical: 22},
});
