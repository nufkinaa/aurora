// Children mode, for the whole account: every device signed in to it shows only what suits the age picked.
// Turning it on is one press; the first time a passcode is chosen too. While it is on, a younger age is one
// press; an older one, or leaving, takes the passcode. The website's sheet (childmode.js), one question at
// a time. What follows a change is AppRoot's (childMode.ts).
import React, {useCallback, useEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Icon from '../components/Icon';
import {ErrorState} from '../components/States';
import Words from '../components/Words';
import {api, ChildModeView} from '../api';
import {useApp} from '../AppContext';
import {adminWord, serverWords, WORDS} from '../authFlow';
import {AGES, ageWords, childModeChanged, keepsLine, limitOf, own, validCode} from '../childMode';
import {RootStackParamList} from '../navigation';
import {leavePage} from '../navLock';
import theme from '../theme';
import {useRouteShown} from '../useRouteShown';
import ChooseSecret from './ChooseSecret';
import {Ask, useBack} from './door';

const {colors, fontSize, spacing} = theme;
const DIGITS = 'The passcode is 4 to 6 digits.';
const digits = (t: string) => t.replace(/\D/g, '').slice(0, 6);
const PIN = {keyboardType: 'number-pad', maxLength: 6} as const;
const PASSCODE = {
  label: 'Passcode',
  problem: (v: string, again?: string) => (!validCode(v) ? DIGITS : again !== undefined && v !== again ? WORDS.mismatch : null),
  note: () => '4 to 6 digits. Aurora remembers it for next time.',
  clean: digits,
  input: PIN,
};

type Step = 'ages' | 'choose' | 'older' | 'leave' | 'forgot';

export default function ChildMode({navigation}: NativeStackScreenProps<RootStackParamList, 'ChildMode'>) {
  const {profileId} = useApp();
  const [view, setView] = useState<ChildModeView | null>(null);
  const [wrong, setWrong] = useState('');
  const [admin, setAdmin] = useState('the admin');
  const [step, setStep] = useState<Step>('ages');
  const [age, setAge] = useState(7);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  useRouteShown(!!view);

  const load = useCallback(() => {
    api
      .childMode(profileId)
      .then(v => {
        setWrong(''); // (not before: "Try again" would go while it tries, and the remote's focus with it)
        setView(v);
        if (v.on && v.maxAge !== null) setAge(v.maxAge);
      })
      .catch(e => setWrong(serverWords(e)));
  }, [profileId]);
  useEffect(() => {
    load();
    api
      .serverInfo()
      .then(i => setAdmin(adminWord(i.adminName)))
      .catch(() => {});
  }, [load]);

  useBack(
    step === 'ages'
      ? null
      : () => {
          setCode('');
          setStep(step === 'forgot' ? 'leave' : 'ages');
        },
  );

  // (AppRoot follows: the lock, everything held dropped, Home, the toast. Its socket hears of the change first,
  // and would say it without the note)
  const ours = async (request: Promise<{profile: Parameters<typeof limitOf>[0]}>, note?: string) => {
    own.asking = true;
    try {
      const r = await request;
      childModeChanged({profileId, kids: limitOf(r.profile), note});
    } catch (e) {
      setCode('');
      return serverWords(e);
    } finally {
      own.asking = false;
    }
  };
  const press = async (request: () => Promise<{profile: Parameters<typeof limitOf>[0]}>) => {
    if (busy) return;
    setBusy(true);
    setWrong((await ours(request())) || '');
    setBusy(false);
  };

  if (!view) {
    return wrong ? (
      <View style={styles.middle}>
        <ErrorState message="Couldn't open Children mode" detail={wrong} edgeLeft={false} onAction={load} />
      </View>
    ) : null;
  }
  const now = view.on ? view.maxAge : null;

  if (step === 'choose') {
    return (
      <ChooseSecret
        title="A passcode, so only you can leave"
        rules={PASSCODE}
        go="Turn on"
        uiId="child.on"
        onSave={pin => ours(api.childModeOn(profileId, {maxAge: age, newPasscode: pin}))}
      />
    );
  }
  if (step === 'older' || step === 'leave') {
    const older = step === 'older';
    return (
      <Ask
        key={step}
        title={older ? `Allow ${ageWords(age).toLowerCase()}?` : 'Leave Children mode'}
        sub="Its passcode, please."
        label="Passcode"
        secret
        {...PIN}
        value={code}
        onChange={v => setCode(digits(v))}
        go={older ? 'Allow' : 'Leave'}
        uiId={older ? 'child.age' : 'child.off'}
        onGo={v => {
          if (!validCode(v)) return DIGITS;
          return ours(older ? api.childModeOn(profileId, {maxAge: age, passcode: v}) : api.childModeOff(profileId, v));
        }}>
        <Btn uiId="child.forgot" label="Forgot it?" onPress={() => setStep('forgot')} />
      </Ask>
    );
  }
  if (step === 'forgot') {
    if (view.forgot && !view.forgot.password) {
      return (
        <View style={styles.page}>
          <Text style={styles.title}>Forgot the passcode?</Text>
          <Text style={styles.sub}>{view.forgot.google ? 'Leave Children mode on your phone or the website, where Google can say it is you.' : `Ask ${admin}: it can be cleared on the admin page.`}</Text>
          <View style={styles.row}>
            <Btn primary label="Back" hasTVPreferredFocus onPress={() => setStep('leave')} />
          </View>
        </View>
      );
    }
    return (
      <Ask
        key="forgot"
        title="Forgot the passcode?"
        sub="Prove it's you: that turns Children mode off, and you choose a new passcode next time."
        label="Your own password"
        secret
        value={password}
        onChange={setPassword}
        textContentType="password"
        autoComplete="current-password"
        go="Turn it off"
        uiId="child.forgot"
        onGo={v => (v ? ours(api.childModeForgot(profileId, {password: v}), 'You choose a new passcode next time.') : WORDS.noPassword)}
      />
    );
  }

  const pick = (a: number) => {
    setWrong('');
    if (now === null) return setAge(a);
    // (a younger age only shows less: no passcode)
    if (a < now) return press(() => api.childModeOn(profileId, {maxAge: a}));
    setAge(a);
    if (a > now) setStep('older');
  };
  const sees = now === null ? age : now;
  return (
    <View style={styles.page}>
      <Text style={styles.title}>{now === null ? 'Children mode' : 'Children mode is on'}</Text>
      <Text style={styles.sub}>{now === null ? 'On every device signed in as you, until you leave it.' : 'Something older, or leaving, takes the passcode.'}</Text>
      <View style={styles.ages}>
        {/* (off: resting on an age shows what a child will find) */}
        <Words uiId="child.age" words={AGES.map(a => ({id: String(a), label: ageWords(a)}))} on={String(sees)} onPick={id => pick(Number(id))} pickOnFocus={now === null} claimFocus={now === null} edgeLeft={false} inset={61} />
      </View>
      <View style={styles.finds}>
        {[keepsLine(sees), 'Search and Home show nothing else.', 'No downloads, and nobody switches to another person.'].map(line => (
          <View key={line} style={styles.find}>
            <Icon name="check" size={17} color={colors.textDim} />
            <Text style={styles.findText}>{line}</Text>
          </View>
        ))}
      </View>
      <View style={styles.row}>
        {now === null ? (
          <Btn uiId="child.on" primary label="Turn on" busy={busy} onPress={() => (view.passcodeSet ? press(() => api.childModeOn(profileId, {maxAge: age})) : setStep('choose'))} />
        ) : (
          <Btn uiId="child.off" primary label="Leave Children mode" hasTVPreferredFocus onPress={() => setStep('leave')} />
        )}
        <Btn label={now === null ? 'Cancel' : 'Stay'} onPress={() => leavePage(navigation)} />
      </View>
      {wrong ? <Text style={styles.wrong}>{wrong}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  middle: {flex: 1, justifyContent: 'center'},
  page: {flex: 1, alignItems: 'center', paddingTop: 104},
  title: {color: colors.text, fontSize: 34, lineHeight: 40, fontWeight: '700', letterSpacing: -0.8},
  sub: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 22, marginTop: 6, maxWidth: 520, textAlign: 'center'},
  ages: {marginTop: 26},
  finds: {width: 470, marginTop: spacing.lg, gap: 8},
  find: {flexDirection: 'row', alignItems: 'center', gap: 12},
  findText: {color: colors.text, fontSize: 17, lineHeight: 24},
  row: {flexDirection: 'row', gap: 10, marginTop: spacing.xl},
  wrong: {color: colors.bad, fontSize: fontSize.body, lineHeight: 22, marginTop: spacing.md},
});
