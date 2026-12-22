// Getting in without a face to press: signing in, and the ways to the other pages of the door: asking for
// a profile, a forgotten password, Google. The website's (screens/login.js), one question at a time.
// Google's answer and an emailed reset link arrive as links (links.ts), also into an app that was closed.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, Keyboard, StyleSheet, TextInput, View} from 'react-native';
import Svg, {Path} from 'react-native-svg';
import {api, ApiError, GoogleOutcome, Profile, ResetOptions} from '../../api';
import {adminWord, googleNext, refusalWords, WORDS} from '../../authFlow';
import Btn from '../ui/Btn';
import {linkHosts, onAuthLink} from '../links';
import {parseGoogleAuth, parsePhoneLink} from '../linkParse';
import AskForProfile, {FromGoogle} from './AskForProfile';
import {Ask, BigFace, Door, Links, nameField, Next, oldSecret, Tell} from './Door';
import Forgot, {NewSecret} from './Forgot';
import GoogleCode from './GoogleCode';
import {dropPending, finishGoogleTab, NOT_FINISHED, openGoogleTab, pendingIntent} from './google';
import {GoogleIntent, googleWay} from './handoff';
import {forgetLast, Last, OnSignedIn, useFinish} from './state';

type Step =
  | {v: 'name'}
  | {v: 'password'}
  | {v: 'signup'; google?: FromGoogle}
  | {v: 'forgot'}
  | {v: 'google'; intent: GoogleIntent}
  | {v: 'new'; token: string; name: string}
  | {v: 'moment'}
  | {v: 'ended'};

type Props = {
  onSignedIn: OnSignedIn;
  start?: 'signin' | 'signup' | 'forgot';
  /** the face whose password is forgotten */
  profile?: Profile | null;
  /** who signed in here last, on a server that shows no faces */
  last?: Last | null;
  /** back to the faces; left out, this door is the floor */
  onLeave?: () => void;
  notice?: string;
  /** what opened this door: Google's answer, an emailed link */
  link?: string | null;
};

const from = (intent: GoogleIntent | null): Step => (intent === 'reset' ? {v: 'forgot'} : intent === 'signup' ? {v: 'signup'} : {v: 'name'});
const FAILED = "That didn't work. Try again.";

export default function AuthDoor({onSignedIn, start = 'signin', profile = null, last = null, onLeave, notice, link}: Props) {
  const [known, setKnown] = useState(last);
  const [step, setStep] = useState<Step>(start === 'signup' ? {v: 'signup'} : start === 'forgot' ? {v: 'forgot'} : last ? {v: 'password'} : {v: 'name'});
  const [as, setAs] = useState(last?.as || '');
  const [wrong, setWrong] = useState('');
  const [info, setInfo] = useState<{googleApp?: boolean; googleDevice?: boolean; adminName?: string} | null>(null);
  const [ways, setWays] = useState<ResetOptions | null>(null);
  const [leaving, setLeaving] = useState(false); // (Google's tab is on its way up)
  const finish = useFinish(onSignedIn);
  // (a server without a name for its admin says "the admin")
  const admin = adminWord([info?.adminName, ways?.adminName].find(n => n && !/^the admin$/i.test(n.trim())));
  const way = googleWay(info);

  useEffect(() => {
    let live = true;
    api
      .serverInfo()
      .then(i => live && setInfo(i))
      .catch(() => live && setInfo({}));
    api
      .resetOptions()
      .then(o => live && setWays(o))
      .catch(() => live && setWays({google: false, email: false, admin: true}));
    return () => {
      live = false;
    };
  }, []);

  const go = useCallback((to: Step, say = '') => {
    if (to.v === 'moment' || to.v === 'google' || to.v === 'name') Keyboard.dismiss(); // (no field that asks for it)
    setWrong(say);
    setStep(to);
  }, []);
  const quiet = () => wrong && setWrong('');

  // ---- Google ----
  // true: it was an answer, and it is on screen
  const answered = useCallback(
    (intent: GoogleIntent, o: GoogleOutcome | null) => {
      const next = googleNext(o || {}, intent === 'reset' ? 'reset' : 'signin');
      if (next.next === 'wait') return false;
      if (next.next === 'reset') go({v: 'new', token: next.token, name: next.name});
      else if (next.next === 'stranger' && o?.pollId) go({v: 'signup', google: {pollId: o.pollId, email: next.email, name: String(o.signup?.name || '')}});
      else if (next.next !== 'signedIn' || !finish(o!)) go(from(intent), next.next === 'error' ? next.words : NOT_FINISHED);
      return true;
    },
    [finish, go],
  );
  const google = async (intent: GoogleIntent) => {
    if (leaving) return;
    setWrong('');
    if (way === 'tab') {
      setLeaving(true);
      if (await openGoogleTab(intent).catch(() => false)) return;
      setLeaving(false);
    }
    if (info?.googleDevice) go({v: 'google', intent});
    else setWrong("Google can't open on this phone.");
  };
  // back from the tab without an answer: the button can be pressed again
  useEffect(() => {
    const sub = AppState.addEventListener('change', st => st === 'active' && setTimeout(() => setLeaving(false), 1200));
    return () => sub.remove();
  }, []);

  const arrived = async (url: string) => {
    const mail = parsePhoneLink(url, linkHosts());
    if (mail?.kind === 'resetLink') {
      go({v: 'moment'});
      try {
        go({v: 'new', token: mail.token, name: (await api.resetCheck(mail.token))?.name || ''});
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) go({v: 'forgot'}, WORDS.offline);
        else go({v: 'ended'});
      }
      return;
    }
    const g = parseGoogleAuth(url);
    if (!g) return;
    const intent = (await pendingIntent()) || 'signin';
    setLeaving(false);
    if (!g.code) {
      await dropPending();
      return go(from(intent), g.error || NOT_FINISHED);
    }
    go({v: 'moment'});
    try {
      answered(intent, await finishGoogleTab(g.code));
    } catch (e) {
      const err = e instanceof ApiError ? e : null;
      go(from(intent), err?.status === 410 ? NOT_FINISHED : refusalWords(err, 'google', admin).words);
    }
  };
  const heard = useRef(arrived);
  heard.current = arrived;
  useEffect(() => {
    if (link) heard.current(link);
    return onAuthLink(u => heard.current(u));
  }, [link]);

  const googleButton = (intent: GoogleIntent) =>
    way ? <Btn mark={<GoogleG />} label="Continue with Google" uiId={intent === 'signup' ? 'phone.auth.google.signup' : 'phone.auth.google'} busy={leaving} onPress={() => google(intent)} style={s.google} /> : null;

  // ---- signing in ----
  const signIn = async (who: string, password: string) => {
    try {
      return finish(await api.login(who, password), password) ? '' : FAILED;
    } catch (e) {
      const no = refusalWords(e instanceof ApiError ? e : null, 'signin', admin).words;
      return known && no === WORDS.badSignin ? WORDS.badPassword : no;
    }
  };
  // (a password manager fills both at once: then there is no second question)
  const filled = useRef('');
  const newHere = {label: 'New here? Ask for a profile', uiId: 'signin.tab.request', onPress: () => go({v: 'signup'})};
  const someoneElse = () => {
    forgetLast();
    setKnown(null);
    setAs('');
    go({v: 'name'});
  };

  switch (step.v) {
    case 'name':
      return (
        <Door back={onLeave} foot={newHere}>
          <Ask
            key="name"
            title="Sign in"
            sub={notice}
            label="Username or email"
            placeholder="Username or email"
            start={as}
            {...nameField}
            autoFocus={false}
            wrong={wrong}
            onChange={quiet}
            onGo={async v => {
              const who = v.trim();
              if (!who) return WORDS.noIdentifier;
              setAs(who);
              const no = filled.current ? await signIn(who, filled.current) : '';
              if (no || !filled.current) go({v: 'password'}, no);
            }}>
            {/* (for a password manager only: no finger can land in it) */}
            <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={s.filled}>
              <TextInput {...HIDDEN} secureTextEntry onChangeText={t => void (filled.current = t)} />
            </View>
            {googleButton('signin')}
          </Ask>
        </Door>
      );
    case 'password':
      return (
        <Door back={known ? onLeave : () => go({v: 'name'})} foot={known ? newHere : null}>
          <Ask
            key="password"
            title={known ? known.name : 'Your password'}
            sub={known ? notice : as}
            face={known ? <BigFace who={known} /> : null}
            label="Password"
            placeholder="Password"
            {...oldSecret}
            autoFocus={!known}
            wrong={wrong}
            onChange={quiet}
            go="Sign in"
            uiId="signin.submit"
            onGo={v => (v ? signIn(as, v) : WORDS.noPassword)}>
            <Links links={[{label: 'Forgot your password?', uiId: 'signin.forgot', onPress: () => go({v: 'forgot'})}, known && {label: 'Someone else', onPress: someoneElse}]} />
          </Ask>
        </Door>
      );
    case 'signup':
      return (
        <AskForProfile
          key={step.google?.pollId || 'plain'}
          admin={admin}
          google={step.google}
          googleButton={googleButton('signup')}
          wrong={wrong}
          onBack={start === 'signup' && onLeave ? onLeave : () => go({v: 'name'})}
          onHaveOne={start === 'signup' ? null : () => go({v: 'name'})}
        />
      );
    case 'forgot':
      return (
        <Forgot
          admin={admin}
          ways={ways}
          profile={profile}
          as={as}
          wrong={wrong}
          onGoogle={ways?.google && way ? () => google('reset') : null}
          onToken={(token, name) => go({v: 'new', token, name})}
          onExit={() => {
            Keyboard.dismiss();
            if (start === 'forgot' && onLeave) onLeave();
            else go(as ? {v: 'password'} : {v: 'name'});
          }}
        />
      );
    case 'google':
      return <GoogleCode intent={step.intent} onAnswer={o => answered(step.intent, o)} onWrong={words => go(from(step.intent), words)} onBack={() => go(from(step.intent))} />;
    case 'new':
      return <NewSecret token={step.token} name={step.name} admin={admin} onSaved={finish} onBack={() => go({v: 'forgot'})} />;
    case 'moment':
      return (
        <Door back={null}>
          <Tell title="One moment" />
        </Door>
      );
    case 'ended':
      return (
        <Door back={onLeave || (() => go({v: 'name'}))}>
          <Tell title="This link has ended" sub="It works once, for 30 minutes.">
            <Next label="Get a new one" uiId="phone.reset.restart" onPress={() => go({v: 'forgot'})} />
          </Tell>
        </Door>
      );
  }
}

const HIDDEN = {autoComplete: 'current-password', textContentType: 'password', importantForAutofill: 'yes', focusable: false, caretHidden: true} as const;

// Google's four-colour G (their geometry)
const GoogleG = () => (
  <Svg width={20} height={20} viewBox="0 0 48 48">
    <Path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <Path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <Path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <Path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </Svg>
);

const s = StyleSheet.create({
  filled: {position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden'},
  google: {alignSelf: 'center', marginTop: 14},
});
