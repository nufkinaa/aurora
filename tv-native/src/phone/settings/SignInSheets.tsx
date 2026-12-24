// How you get in: your email, your password, Google.
import React, {useEffect, useRef, useState} from 'react';
import {Linking, StyleSheet, Text, TextInput} from 'react-native';
import {api, ApiError, Profile, SigninUser} from '../../api';
import {closeOverlay} from '../../overlay';
import {MIN_PASSWORD} from '../../passRules';
import {showToast} from '../../toast';
import {Code, Wait} from '../auth/Door';
import {useGoogleCode} from '../auth/GoogleCode';
import Btn, {Stack} from '../ui/Btn';
import Field from '../ui/Field';
import Sheet, {CloseBtn, useCloseSheet, useFirstField} from '../ui/Sheet';
import {colors, type} from '../theme';
import {changePassword, linkGoogle, offline, removePassword, said, setEmail} from './server';

export function EmailSheet({id, user, onDone}: {id: string; user: SigninUser; onDone: () => void}) {
  const had = user.email || '';
  return (
    <Sheet title="Email" sub="Sign in with it, and get back in if you forget your password." onClose={closeOverlay}>
      <EmailForm id={id} had={had} mayGo={!!had && !!(user.username || user.hasGoogle)} onDone={onDone} />
    </Sheet>
  );
}
function EmailForm({id, had, mayGo, onDone}: {id: string; had: string; mayGo: boolean; onDone: () => void}) {
  const close = useCloseSheet();
  const field = useFirstField();
  const [email, setText] = useState(had);
  const [bad, setBad] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (value: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await setEmail(id, value);
      onDone();
      close();
    } catch (e) {
      setBad(said(e));
    }
    setBusy(false);
  };
  return (
    <>
      <Field ref={field} value={email} onChangeText={t => (setText(t), setBad(''))} error={bad} accessibilityLabel="Email" placeholder="you@example.com" maxLength={80} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" returnKeyType="done" onSubmitEditing={() => save(email.trim())} style={s.first} />
      <Stack style={s.acts}>
        <Btn primary label="Save" uiId="settings.email.save" busy={busy} onPress={() => save(email.trim())} />
        {/* (somebody known by nothing but the email keeps it) */}
        {mayGo ? <Btn danger label="Remove" disabled={busy} onPress={() => save('')} /> : <CloseBtn label="Cancel" />}
      </Stack>
    </>
  );
}

/** The old one and the new one. Whoever forgot the old one may leave it out on a phone the server knows
 *  them by; every other device is signed out then. `open`: a house where nobody has to sign in. */
export function PasswordSheet({me, signedIn, open}: {me: Profile; signedIn: boolean; open: boolean}) {
  return (
    <Sheet title={me.hasPassword ? 'Change your password' : 'Choose a password'} onClose={closeOverlay}>
      <PasswordForm me={me} signedIn={signedIn} open={open} />
    </Sheet>
  );
}
function PasswordForm({me, signedIn, open}: {me: Profile; signedIn: boolean; open: boolean}) {
  const close = useCloseSheet();
  const has = me.hasPassword;
  const first = useFirstField();
  const second = useRef<TextInput>(null);
  const [old, setOld] = useState('');
  const [fresh, setFresh] = useState('');
  // (whoever is signed in may, as a rule: the server says when not)
  const [mayForget, setMayForget] = useState(!!has && signedIn);
  const [forgot, setForgot] = useState(false);
  const [bad, setBad] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (has && signedIn)
      api
        .passwordOptions()
        .then(o => setMayForget(!o.needsCurrent))
        .catch(() => {});
  }, [has, signedIn]);
  const run = async (work: () => Promise<void>, why: (e: unknown) => string) => {
    if (busy) return;
    setBusy(true);
    setBad('');
    try {
      await work();
      close();
    } catch (e) {
      setBad(why(e));
    }
    setBusy(false);
  };
  const save = () => {
    if (fresh.length < MIN_PASSWORD) return setBad(`At least ${MIN_PASSWORD} characters.`);
    run(
      async () => {
        const others = await changePassword(me.id, fresh, forgot ? null : old);
        showToast(others ? 'New password saved. Your other devices are signed out.' : 'New password saved');
      },
      e => (e instanceof ApiError && e.status === 401 && !forgot ? 'That is not your password now.' : said(e)),
    );
  };
  const drop = () =>
    run(
      async () => {
        await removePassword(me.id, old);
        showToast('Password removed');
      },
      e => (offline(e) ? said(e) : 'Type your password now first, to remove it.'),
    );
  const secret = {secureTextEntry: true, autoCapitalize: 'none', autoCorrect: false, maxLength: 128} as const;
  return (
    <>
      {has && !forgot ? <Field ref={first} label="Your password now" value={old} onChangeText={setOld} {...secret} autoComplete="current-password" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => second.current?.focus()} style={s.first} /> : null}
      {mayForget && !forgot ? (
        <Btn
          quiet
          small
          label="I forgot it"
          uiId="profile.forgotcurrent"
          onPress={() => {
            setForgot(true);
            setBad('');
            second.current?.focus();
          }}
          style={s.forgot}
        />
      ) : null}
      <Field ref={has ? second : first} label="New password" value={fresh} onChangeText={t => (setFresh(t), setBad(''))} error={bad} {...secret} autoComplete="new-password" returnKeyType="done" submitBehavior="submit" onSubmitEditing={save} style={s.next} />
      {has ? <Text style={type.small}>{`${forgot ? 'You are signed in here, so a new password is enough. ' : ''}Your TV and your other devices will then ask you to sign in again.`}</Text> : null}
      <Stack style={s.acts}>
        <Btn primary label="Save" uiId="profile.save" busy={busy} onPress={save} />
        {has && open ? <Btn quiet label="Remove password" disabled={busy} onPress={drop} /> : <CloseBtn label="Cancel" />}
      </Stack>
    </>
  );
}

/** Somebody who is signed in adds Google: its page cannot tell who that is, so it is a code typed there. */
export function GoogleSheet({onDone}: {onDone: () => void}) {
  return (
    <Sheet title="Connect Google" onClose={closeOverlay}>
      <GoogleForm onDone={onDone} />
    </Sheet>
  );
}
function GoogleForm({onDone}: {onDone: () => void}) {
  const close = useCloseSheet();
  const end = (words: string) => close(() => showToast(words));
  const at = useGoogleCode(
    'signin',
    (o, pollId) => {
      if (o.linkable)
        linkGoogle(pollId).then(
          () => {
            onDone();
            end('Google is connected');
          },
          e => end(said(e, "Couldn't connect Google. Try again.")),
        );
      else if (o.pending) return false;
      else end('That Google account belongs to another profile.');
      return true;
    },
    end,
  );
  return (
    <>
      <Text style={type.body}>
        {'Open '}
        <Text style={s.link} accessibilityRole="link" onPress={() => at && Linking.openURL(at.url).catch(() => {})}>
          {at ? at.url.replace(/^https?:\/\/(www\.)?/, '') : 'google.com/device'}
        </Text>
        {' and type this code:'}
      </Text>
      <Code>{at?.code || null}</Code>
      <Wait>{at ? 'This goes on by itself' : 'One moment'}</Wait>
      <Stack style={s.acts}>
        <CloseBtn label="Cancel" />
      </Stack>
    </>
  );
}

const s = StyleSheet.create({
  first: {marginTop: 8},
  next: {marginTop: 14},
  forgot: {alignSelf: 'flex-start', marginLeft: -12, marginTop: 2, marginBottom: -8},
  acts: {marginTop: 24, marginBottom: 6},
  link: {color: colors.text, fontWeight: '600', textDecorationLine: 'underline'},
});
