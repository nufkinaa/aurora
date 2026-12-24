// Signing this TV in, on a server that wants it (or when a sign-in ended). The way in is the phone: a code
// that a signed-in phone or computer says yes to. Typing is the second way, one question at a time.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import Svg, {Path} from 'react-native-svg';
import {again} from '../again';
import Btn from '../components/Btn';
import {api, ApiError, getBaseUrl, SigninResult} from '../api';
import {adminWord, cap, refusalWords, WORDS} from '../authFlow';
import {clearKidsLock, loadKidsLock, pushRecentProfile, saveKidsLock} from '../storage';
import {Ask, CodePage, Door, Tell, useBack} from './door';
import GoogleDevice from './GoogleDevice';
import Reset from './Reset';

declare const performance: {now: () => number};

const POLL_MS = 1000;
// a code that could not be made is asked for again after this
const AGAIN_S = 20;

export type OnSignedIn = (profileId: string, token: string, session: string, extra?: {mustReset?: boolean; typed?: string | null}) => void;

/** What a sign-in hands over, once. The lock of children mode follows who signed the TV in: a grown-up's
 *  sign-in lets the TV in, so a lock left from before no longer stands; signed in as a child, the TV is
 *  locked to that child, as entering from "Who's watching?" does. */
export function useFinish(onSignedIn: OnSignedIn) {
  const done = useRef(false);
  const signedIn = useRef(onSignedIn);
  signedIn.current = onSignedIn;
  const finish = useCallback(
    (r: Partial<SigninResult>, typed: string | null = null) => {
      if (done.current || !r.profile?.id || !r.profileToken || !r.session) return;
      done.current = true;
      const {id, kids} = r.profile;
      if (kids && typeof kids.maxAge === 'number') saveKidsLock({id, maxAge: kids.maxAge});
      else loadKidsLock().then(l => l && clearKidsLock());
      pushRecentProfile(id).catch(() => {});
      signedIn.current(id, r.profileToken, r.session, r.mustReset ? {mustReset: true, typed} : undefined);
    },
    [],
  );
  return {finish, done};
}

/** The page with this TV's code. The code lives five minutes: a fresh one comes just before it ends. */
export function PhoneCode({title, notice, admin, finish, done, children}: {title: string; notice?: string | null; admin: string; finish: (r: Partial<SigninResult>) => void; done: React.RefObject<boolean>; children: React.ReactNode}) {
  const [pair, setPair] = useState<{code: string; linkPath: string} | null>(null);
  const [wrong, setWrong] = useState('');
  useEffect(() => {
    let live = true;
    // One thing at a time: the next question, or the next code. (With a clock of its own for each, a TV that came
    // back to this page after its code had ended made two codes at once, and listened for the one it did not show.)
    let next: ReturnType<typeof setTimeout> | undefined;
    const later = (what: () => void, ms: number) => (next = setTimeout(what, ms));
    const start = async () => {
      setPair(null);
      try {
        const r = await api.deviceStart();
        if (!live) return;
        setWrong('');
        setPair({code: r.code, linkPath: r.linkPath});
        // (10 s early, so the square on the screen can always be used)
        const ends = performance.now() + Math.max(30, (r.expiresIn || 300) - 10) * 1000;
        const ask = async () => {
          const from = performance.now();
          let ended = false;
          try {
            const p = await api.devicePoll(r.code, r.secret);
            if (live && !p.pending) finish(p);
          } catch (e) {
            // 410: ended, or used already
            ended = e instanceof ApiError && e.status === 410;
          }
          if (!live || done.current) return;
          if (ended || performance.now() >= ends) start();
          else later(ask, POLL_MS - (performance.now() - from));
        };
        later(ask, POLL_MS);
      } catch (e) {
        if (!live) return;
        const err = e instanceof ApiError ? e : null;
        setWrong(refusalWords(err, 'google', admin).words);
        later(start, Math.max(AGAIN_S, err?.retryAfter || 0) * 1000);
      }
    };
    start();
    return () => {
      live = false;
      clearTimeout(next);
    };
    // (the admin's name comes in a moment after the page: no reason for another code)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finish, done]);
  const base = getBaseUrl();
  return (
    <CodePage
      title={title}
      notice={notice}
      address={`${base.replace(/^https?:\/\/(www\.)?/, '')}/link`}
      qr={pair ? base + pair.linkPath : null}
      code={pair ? pair.code : null}
      wrong={wrong}
      waiting="This page goes on by itself">
      {children}
    </CodePage>
  );
}

type View_ = 'code' | 'name' | 'password' | 'google' | 'forgot' | 'new';

export default function SignIn({onSignedIn, notice}: {onSignedIn: OnSignedIn; notice?: string}) {
  const [view, setView] = useState<View_>('code');
  // the button a page was opened with takes the focus when it closes
  const [from, setFrom] = useState<View_>('name');
  const [as, setAs] = useState('');
  const [password, setPassword] = useState('');
  const [admin, setAdmin] = useState('the admin');
  const [hasGoogle, setHasGoogle] = useState(false);
  // a Google account that nobody here uses
  const [stranger, setStranger] = useState('');
  const {finish, done} = useFinish(onSignedIn);

  useEffect(() => {
    let live = true;
    again(() => api.serverInfo(), () => live)
      .then(i => {
        if (!live) return;
        setHasGoogle(!!i.googleDevice);
        setAdmin(adminWord(i.adminName));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const open = (to: View_) => {
    if (view === 'code' && to !== 'code') setFrom(to);
    if (to !== 'new') setStranger('');
    setView(to);
  };
  const back = view === 'password' ? () => open('name') : () => open('code');
  // (the forgotten password has its own steps back)
  useBack(view === 'code' || view === 'forgot' ? null : back);

  return (
    <Door>
      {view === 'code' ? (
        <PhoneCode title="Sign in with your phone" notice={notice} admin={admin} finish={finish} done={done}>
          <Btn uiId="signin.tab.signin" label="Type a password" hasTVPreferredFocus={from === 'name'} onPress={() => open('name')} />
          {hasGoogle ? <Btn uiId="signin.mode.google" leading={<GoogleG />} label="Continue with Google" hasTVPreferredFocus={from === 'google'} onPress={() => open('google')} /> : null}
          <Btn uiId="signin.tab.request" label="New here?" hasTVPreferredFocus={from === 'new'} onPress={() => open('new')} />
        </PhoneCode>
      ) : view === 'name' ? (
        <Ask
          key="name"
          title="Sign in"
          label="Username or email"
          value={as}
          onChange={setAs}
          keyboardType="email-address"
          textContentType="username"
          autoComplete="username"
          maxLength={80}
          go="Continue"
          onGo={v => {
            if (!v.trim()) return WORDS.noIdentifier;
            open('password');
          }}
        />
      ) : view === 'password' ? (
        <Ask
          key="password"
          title="Your password"
          sub={as.trim()}
          label="Password"
          secret
          value={password}
          onChange={setPassword}
          textContentType="password"
          autoComplete="current-password"
          go="Sign in"
          uiId="signin.submit"
          onGo={async v => {
            if (!v) return WORDS.noPassword;
            try {
              finish(await api.login(as.trim(), v), v);
            } catch (e) {
              return refusalWords(e instanceof ApiError ? e : null, 'signin', admin).words;
            }
          }}>
          <Btn uiId="signin.forgot" label="Forgot your password?" onPress={() => open('forgot')} />
        </Ask>
      ) : view === 'google' ? (
        <GoogleDevice
          intent="signin"
          onOutcome={(next, raw) => {
            if (next.next === 'signedIn') finish(raw);
            else if (next.next === 'stranger') {
              setStranger(next.email || 'That account');
              open('new');
            }
          }}
          onBack={back}
        />
      ) : view === 'forgot' ? (
        <Reset admin={admin} googleDevice={hasGoogle} who={as.trim()} onSignedIn={r => finish(r)} onExit={() => open('password')} />
      ) : (
        <Tell
          title={stranger ? 'Nobody here uses that account' : 'New here?'}
          sub={`${stranger ? `${stranger} has no profile yet. ` : ''}On your phone or computer, open ${getBaseUrl().replace(/^https?:\/\/(www\.)?/, '')} and ask for a profile. ${cap(admin)} says yes, and then you sign in here.`}>
          <Btn uiId="signin.sent.back" primary label="Done" hasTVPreferredFocus onPress={back} />
        </Tell>
      )}
    </Door>
  );
}

// Google's four-colour G (their geometry)
const GoogleG = () => (
  <Svg width={19} height={19} viewBox="0 0 48 48">
    <Path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <Path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <Path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <Path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </Svg>
);
