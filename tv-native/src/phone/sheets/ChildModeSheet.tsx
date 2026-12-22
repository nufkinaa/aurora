// Children mode, for the whole account: every device signed in as you shows only what suits the age that
// was picked. Turning it on is one press; the first time a passcode is chosen too. While it is on, a
// younger age is one press, an older one or leaving takes the passcode. AppRoot follows what changed.
import React, {useEffect, useRef, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {api, ApiError, ChildModeView, Profile} from '../../api';
import {useApp} from '../../AppContext';
import {adminWord, refusalWords} from '../../authFlow';
import {AGES, ageWords, childModeChanged, keepsLine, limitOf, own, validCode} from '../../childMode';
import {showToast} from '../../toast';
import {useKeys} from '../auth/Door';
import Bone from '../ui/Bone';
import Btn, {Stack} from '../ui/Btn';
import Field from '../ui/Field';
import Sheet, {CloseBtn, useCloseSheet, useFirstField} from '../ui/Sheet';
import Tap from '../ui/Tap';
import {colors, edge, FIXED, radius, type} from '../theme';

const DIGITS = 'The passcode is 4 to 6 digits.';

export default function ChildModeSheet({onClose}: {onClose: () => void}) {
  const {profileId} = useApp();
  const [view, setView] = useState<ChildModeView | null>(null);
  const [forgot, setForgot] = useState(false);
  const [admin, setAdmin] = useState('the admin');
  const gone = useRef(onClose);
  gone.current = onClose;
  useEffect(() => {
    let live = true;
    api
      .childMode(profileId)
      .then(v => live && setView(v))
      .catch(e => {
        if (!live) return;
        gone.current();
        showToast(e instanceof ApiError && e.status ? e.message : "Couldn't open Children mode");
      });
    return () => {
      live = false;
    };
  }, [profileId]);
  // whoever has no password asks whoever runs the server
  const canProve = !!view?.forgot?.password;
  useEffect(() => {
    if (forgot && !canProve)
      api
        .serverInfo()
        .then(i => setAdmin(adminWord(i.adminName)))
        .catch(() => {});
  }, [forgot, canProve]);

  const on = !!view?.on;
  const [title, sub] = !view
    ? ['Children mode', null]
    : forgot
      ? ['Forgot the passcode?', canProve ? "Prove it's you: that turns Children mode off, and you choose a new passcode next time." : `Ask ${admin}: the passcode can be cleared on the admin page.`]
      : on
        ? ['Children mode is on', 'Something older, or leaving, takes the passcode.']
        : ['Children mode', 'On every device signed in as you, until you leave it.'];
  return (
    <Sheet title={title} sub={sub} onClose={onClose}>
      {!view ? (
        <Bone h={54} r={radius.ask} style={s.bone} />
      ) : forgot ? (
        <Forgot canProve={canProve} onBack={() => setForgot(false)} />
      ) : on ? (
        <WhileOn now={view.maxAge ?? 0} onForgot={() => setForgot(true)} />
      ) : (
        <TurnOn first={!view.passcodeSet} />
      )}
    </Sheet>
  );
}

/** Asks the server; what came of it sends the sheet away, and the app follows. */
function useAsk() {
  const {profileId} = useApp();
  const close = useCloseSheet();
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState('');
  useEffect(() => () => void (own.asking = false), []);
  const ask = async (request: Promise<{profile: Profile}>, note?: string) => {
    if (busy) return;
    setBusy(true);
    setBad('');
    own.asking = true;
    try {
      const r = await request;
      close(() => childModeChanged({profileId, kids: limitOf(r.profile), note}));
    } catch (e) {
      own.asking = false;
      setBad(refusalWords(e instanceof ApiError ? e : null, 'newPassword').words);
      setBusy(false);
      return false;
    }
    return true;
  };
  return {profileId, ask, busy, bad, setBad};
}

function Ages({now, onPick}: {now: number; onPick: (a: number) => void}) {
  return (
    <View style={s.ages} accessibilityRole="radiogroup" accessibilityLabel="Who is watching?">
      {AGES.map(a => (
        <Tap key={a} hitSlop={0} uiId="child.age" accessibilityRole="radio" accessibilityLabel={ageWords(a)} accessibilityState={{checked: a === now}} onPress={() => onPick(a)} style={[s.age, a === 0 && s.all, a === now && s.chosen]}>
          <Text style={[type.buttonSmall, a === now ? null : s.quiet]} numberOfLines={1} maxFontSizeMultiplier={FIXED}>
            {a === 0 ? 'All ages' : a}
          </Text>
        </Tap>
      ))}
    </View>
  );
}
const Sees = ({children}: {children: string}) => (
  <View style={s.sees}>
    <View style={s.dot} />
    <Text style={[type.body, s.words]}>{children}</Text>
  </View>
);
const digits = (t: string) => t.replace(/\D/g, '').slice(0, 6);
const CODE = {keyboardType: 'number-pad', maxLength: 6, importantForAutofill: 'no', returnKeyType: 'done', submitBehavior: 'submit'} as const;

function TurnOn({first}: {first: boolean}) {
  const {profileId, ask, busy, bad, setBad} = useAsk();
  const typing = useKeys() > 0;
  const [age, setAge] = useState(7);
  const [code, setCode] = useState('');
  const go = () => {
    if (first && !validCode(code)) return setBad(DIGITS);
    ask(api.childModeOn(profileId, {maxAge: age, ...(first ? {newPasscode: code} : {})}));
  };
  return (
    <>
      <Ages now={age} onPick={setAge} />
      {/* (while the passcode is typed its button has to fit over the keyboard) */}
      {typing ? null : (
        <View style={s.list}>
          <Sees>{keepsLine(age)}</Sees>
          <Sees>Search and Home show nothing else.</Sees>
          <Sees>No downloads, and nobody switches to another person.</Sees>
        </View>
      )}
      {first ? (
        // (chosen once and in plain sight, so it is typed once)
        <View style={s.first}>
          <Text style={type.name}>A passcode, so only you can leave</Text>
          <Field {...CODE} value={code} onChangeText={t => (setCode(digits(t)), setBad(''))} error={bad} accessibilityLabel="Choose a passcode" placeholder="4 to 6 digits" onSubmitEditing={go} style={s.field} />
          {bad ? null : <Text style={[type.small, s.note]}>You leave Children mode with it. Aurora remembers it for next time.</Text>}
        </View>
      ) : bad ? (
        <Bad>{bad}</Bad>
      ) : null}
      <Stack style={s.acts}>
        <Btn primary label="Turn on" uiId="child.on" busy={busy} onPress={go} />
        <CloseBtn label="Cancel" />
      </Stack>
    </>
  );
}

function WhileOn({now, onForgot}: {now: number; onForgot: () => void}) {
  const {profileId, ask, busy, bad, setBad} = useAsk();
  const [age, setAge] = useState(now);
  const [code, setCode] = useState('');
  const field = useFirstField();
  const older = age > now;
  const pick = (a: number) => {
    // (it only shows less: no passcode)
    if (a < now) return void ask(api.childModeOn(profileId, {maxAge: a}));
    setAge(a);
    field.current?.focus();
  };
  const go = async () => {
    if (!validCode(code)) return setBad(DIGITS);
    if (!(await ask(older ? api.childModeOn(profileId, {maxAge: age, passcode: code}) : api.childModeOff(profileId, code)))) {
      setCode('');
      field.current?.focus();
    }
  };
  return (
    <>
      <Ages now={age} onPick={pick} />
      <Field {...CODE} ref={field} secureTextEntry value={code} onChangeText={t => (setCode(digits(t)), setBad(''))} error={bad} accessibilityLabel="Passcode" placeholder="Passcode" onSubmitEditing={go} style={s.first} />
      <Btn quiet small label="Forgot it?" uiId="child.forgot" onPress={onForgot} style={s.forgot} />
      <Stack style={s.acts}>
        <Btn primary label={older ? `Allow ${ageWords(age).toLowerCase()}` : 'Leave Children mode'} uiId={older ? 'child.age' : 'child.off'} busy={busy} onPress={go} />
        <CloseBtn label="Cancel" />
      </Stack>
    </>
  );
}

function Forgot({canProve, onBack}: {canProve: boolean; onBack: () => void}) {
  const {profileId, ask, busy, bad, setBad} = useAsk();
  const [password, setPassword] = useState('');
  const field = useFirstField();
  const go = async () => {
    if (!password) return setBad('Type your password.');
    if (!(await ask(api.childModeForgot(profileId, {password}), 'You choose a new passcode next time.'))) {
      setPassword('');
      field.current?.focus();
    }
  };
  return (
    <>
      {canProve ? (
        <Field
          ref={field}
          secureTextEntry
          value={password}
          onChangeText={t => (setPassword(t), setBad(''))}
          error={bad}
          accessibilityLabel="Your password"
          placeholder="Your password"
          autoComplete="current-password"
          autoCapitalize="none"
          returnKeyType="done"
          submitBehavior="submit"
          onSubmitEditing={go}
          style={s.field}
        />
      ) : null}
      <Stack style={s.acts}>
        {canProve ? <Btn primary label="Turn it off" uiId="child.forgot" busy={busy} onPress={go} /> : null}
        <Btn label="Back" onPress={onBack} />
      </Stack>
    </>
  );
}
const Bad = ({children}: {children: string}) => (
  <Text style={[type.small, s.bad]} accessibilityLiveRegion="polite">
    {children}
  </Text>
);

const s = StyleSheet.create({
  bone: {marginTop: 12, marginBottom: 180},
  ages: {flexDirection: 'row', gap: 4, padding: 4, marginTop: 12, borderRadius: radius.ask, backgroundColor: colors.fill},
  age: {flex: 1, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: radius.picture},
  all: {flex: 1.5},
  chosen: {backgroundColor: colors.fillStrong, ...edge},
  quiet: {color: colors.textDim},
  list: {gap: 7, marginTop: 18},
  sees: {flexDirection: 'row', gap: 12},
  dot: {width: 6, height: 6, borderRadius: 3, marginTop: 9, backgroundColor: colors.good},
  words: {flex: 1},
  first: {marginTop: 20},
  field: {marginTop: 12},
  note: {marginTop: 6},
  forgot: {alignSelf: 'flex-start', marginLeft: -12, marginTop: 4, marginBottom: -8},
  acts: {marginTop: 24, marginBottom: 6},
  bad: {marginTop: 14, color: colors.bad},
});
