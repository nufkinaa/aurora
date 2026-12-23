// Two small sheets: join a watch party, and say what went wrong.
import React, {useRef, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {api} from '../../api';
import {reportContext} from '../../clientContext';
import {closeOverlay} from '../../overlay';
import {resolvePartyRoute} from '../../party';
import {pushScreen, rootNav} from '../../rootNav';
import {showToast} from '../../toast';
import {track} from '../../usage';
import Btn from '../ui/Btn';
import Field, {CODE_KEYS} from '../ui/Field';
import Line from '../ui/Line';
import Icon from '../ui/Icon';
import Sheet, {useFirstField} from '../ui/Sheet';
import {colors, type} from '../theme';
import Hand, {Closer} from './Hand';

const CODE = 4;

export function JoinPartySheet() {
  const hand: Closer = useRef(null);
  const field = useFirstField();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const join = async () => {
    if (code.length < CODE || busy) return;
    setBusy(true);
    setError('');
    const route = await resolvePartyRoute(code);
    setBusy(false);
    if (!route) return setError('No party has this code. A party ends when its host leaves.');
    track('feat', {f: 'party_join'});
    hand.current?.(() => pushScreen('Player', {...route, party: code}));
  };
  return (
    <Sheet
      title="Join a watch party"
      sub="Type the code the other screen shows."
      onClose={closeOverlay}
      footer={<Btn primary label="Join" uiId="party.join" busy={busy} disabled={code.length < CODE} onPress={join} />}>
      <Hand to={hand} />
      <View style={s.pad}>
        <Field
          value={code}
          onChangeText={t => {
            setError('');
            setCode(t.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8));
          }}
          error={error}
          ref={field}
          {...CODE_KEYS}
          placeholder="ABCD"
          returnKeyType="go"
          onSubmitEditing={join}
          accessibilityLabel="The code"
        />
      </View>
    </Sheet>
  );
}

const ANSWERS = ["It won't play", 'It stops or stutters', "It's the wrong title", 'Something else'];
const ELSE = ANSWERS[3];
/** One question, four answers and a line if one likes. `of`: about this copy, in one's own words. `hint`: where
 *  one was, for whoever reads it. */
export function ReportSheet({hint, of}: {hint?: string; of?: {id: string; title: string}}) {
  const hand: Closer = useRef(null);
  const field = useFirstField(!!of);
  const [answer, setAnswer] = useState(of ? ELSE : '');
  const [more, setMore] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const own = more.trim();
  // ("something else" says nothing by itself)
  const ready = !!answer && (answer !== ELSE || !!own);
  const send = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    const text = answer === ELSE ? own : own ? `${answer}: ${own}` : answer;
    const facts = reportContext('phone');
    try {
      await api.report(`${text}${hint ? `\n\n(${hint})` : ''}`, of ? {...facts, title: of.title, itemId: of.id} : facts, rootNav().profileName);
      track('feat', {f: 'report'});
      hand.current?.();
      showToast("Sent. You'll hear when it's fixed.");
    } catch (e) {
      setError((e as Error)?.message || "Couldn't send it. Try again in a moment.");
      setBusy(false);
    }
  };
  return (
    <Sheet title="What went wrong?" sub={of?.title} onClose={closeOverlay} footer={<Btn primary label="Send" uiId="report.send" busy={busy} disabled={!ready} onPress={send} />}>
      <Hand to={hand} />
      {of ? null : (
        <View accessibilityRole="radiogroup" style={s.answers}>
          {ANSWERS.map((a, i) => (
            <Line key={a} label={a} last={i === ANSWERS.length - 1} uiId="report.answer" right={answer === a ? <Icon name="check" size={22} color={colors.good} /> : null} says={answer === a ? `${a}, chosen` : a} onPress={() => setAnswer(a)} />
          ))}
        </View>
      )}
      <Field ref={field} multiline value={more} onChangeText={setMore} error={error} accessibilityLabel="More about it" placeholder={answer === ELSE ? 'What happened?' : 'Anything to add? (optional)'} style={s.pad} />
      <Text style={[type.small, s.note]}>Your last steps in Aurora and facts about this device go along. Nothing you typed, except a search.</Text>
    </Sheet>
  );
}

const s = StyleSheet.create({
  pad: {marginTop: 8},
  answers: {marginBottom: 8},
  note: {marginTop: 12, marginBottom: 8},
});
