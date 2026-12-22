// Sign in a TV: type the code it shows, or arrive here from the camera with it (links.ts). Who is asking,
// and one press signs that TV in as you. The TV gets the sign-in this phone holds, so a phone that holds
// none for this profile signs in first, on the same page.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Keyboard, Linking} from 'react-native';
import {useRoute} from '@react-navigation/native';
import {api, ApiError, getBaseUrl, getSession, setSession} from '../../api';
import {useApp} from '../../AppContext';
import {refusalWords, WORDS} from '../../authFlow';
import {useMe} from '../../navSection';
import {saveAuthSession} from '../../storage';
import {Ask, Code, Door, Links, nameField, Next, oldSecret, Say, Tell} from '../auth/Door';
import {pairCode, PAIR_CODE_LEN, typedPairCode} from '../linkParse';
import {replacePhone, usePNav} from '../nav';
import {askerName} from '../words';

const TOO_MANY = 'Too many tries. Wait a few minutes, then try again.';
const statusOf = (e: unknown) => (e instanceof ApiError ? e.status : 0);
const wordsOf = (e: unknown) => refusalWords(e instanceof ApiError ? e : null, 'google').words;

type Step = 'type' | 'moment' | 'ended' | 'slow' | 'offline' | 'name' | 'password' | 'confirm' | 'done';

export default function PairTv() {
  const nav = usePNav();
  const {profileId} = useApp();
  const me = useMe(profileId);
  const code = pairCode((useRoute().params as {code?: string | null} | undefined)?.code);
  const [step, setStep] = useState<Step>(code ? 'moment' : 'type');
  const [who, setWho] = useState('');
  const [as, setAs] = useState('');
  const [wrong, setWrong] = useState('');
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  useEffect(() => () => void (live.current = false), []);
  const leave = () => nav.canGoBack() && nav.goBack();
  const again = () => replacePhone('PairTv', {code: null});

  const look = useCallback(async () => {
    if (!code) return setStep('type');
    setStep('moment');
    setWrong('');
    try {
      const info = await api.devicePairDescribe(code);
      // On a server with faces this phone can hold one person's sign-in while it is in another's profile:
      // that one is not this profile's to give away.
      const user = getSession() ? (await api.me().catch(() => null))?.user : null;
      if (!live.current) return;
      setWho(askerName(info));
      setStep(info?.approved ? 'done' : user?.profileId === profileId ? 'confirm' : 'name');
    } catch (e) {
      const st = statusOf(e);
      if (live.current) setStep(st === 429 ? 'slow' : st === 404 || st === 410 ? 'ended' : 'offline');
    }
  }, [code, profileId]);
  useEffect(() => void look(), [look]);

  const signIn = async (password: string) => {
    try {
      const r = await api.login(as, password);
      if (!r.session || r.profile?.id !== profileId) {
        // somebody else's: it is let go of again
        if (r.session) {
          const had = getSession();
          setSession(r.session);
          await api.logout().catch(() => {});
          setSession(had);
        }
        return `That is somebody else's sign-in. Use ${me?.name || 'this profile'}'s, or switch profile first.`;
      }
      setSession(r.session);
      await saveAuthSession(r.session);
      Keyboard.dismiss();
      if (live.current) setStep('confirm');
    } catch (e) {
      return refusalWords(e instanceof ApiError ? e : null, 'signin').words;
    }
  };
  const approve = async () => {
    if (!code || busy) return;
    setBusy(true);
    setWrong('');
    try {
      await api.devicePairApprove(code);
      if (live.current) setStep('done');
    } catch (e) {
      if (!live.current) return;
      const st = statusOf(e);
      if (st === 401) setStep('name');
      else if (st === 410) setStep(/already/i.test((e as ApiError).message || '') ? 'done' : 'ended');
      else setWrong(wordsOf(e));
    } finally {
      if (live.current) setBusy(false);
    }
  };

  switch (step) {
    case 'type':
      return (
        <Door back={leave} foot={{label: 'No Aurora on the TV yet?', onPress: () => Linking.openURL(`${getBaseUrl()}/install#tv`).catch(() => {})}}>
          <Ask
            key="type"
            title="Sign in a TV"
            sub="Type the code on the TV's screen."
            label="The code on the TV"
            placeholder="K7M4Q2"
            code
            clean={typedPairCode}
            autoCapitalize="characters"
            keyboardType="visible-password"
            autoComplete="off"
            importantForAutofill="no"
            maxLength={PAIR_CODE_LEN}
            uiId="phone.pair.continue"
            onGo={async v => {
              const c = pairCode(v);
              if (!c) return 'The code is six letters and numbers.';
              try {
                await api.devicePairDescribe(c);
                if (live.current) replacePhone('PairTv', {code: c});
              } catch (e) {
                const st = statusOf(e);
                return st === 429 ? TOO_MANY : st === 404 || st === 410 ? 'No TV shows that code now. It changes every five minutes.' : wordsOf(e);
              }
            }}
          />
        </Door>
      );
    case 'moment':
      return (
        <Door back={leave}>
          <Tell title="One moment" />
        </Door>
      );
    case 'slow':
      return (
        <Door back={leave}>
          <Tell title="Slow down a little" sub={TOO_MANY}>
            <Next label="Back to Aurora" uiId="phone.pair.done" onPress={leave} />
          </Tell>
        </Door>
      );
    case 'offline':
      return (
        <Door back={leave}>
          <Tell title="Can't reach Aurora" sub="Check your connection, or give it a moment.">
            <Next label="Try again" uiId="phone.pair.retry" onPress={look} />
          </Tell>
        </Door>
      );
    case 'ended':
      return (
        <Door back={leave}>
          <Tell title="That code has ended" sub="A code lives five minutes. The TV has a new one by now.">
            <Next label="Type the new code" uiId="phone.pair.type" onPress={again} />
          </Tell>
        </Door>
      );
    case 'done':
      return (
        <Door back={leave}>
          <Tell title="Look at the TV" sub="It's signing in as you.">
            <Next label="Done" uiId="phone.pair.done" onPress={leave} />
          </Tell>
        </Door>
      );
    case 'name':
      return (
        <Door back={leave}>
          <Ask
            key="name"
            title="Who are you?"
            sub="Sign in, and the TV is next."
            label="Username or email"
            placeholder="Username or email"
            start={as}
            {...nameField}
            onGo={v => {
              if (!v.trim()) return WORDS.noIdentifier;
              setAs(v.trim());
              setStep('password');
            }}
          />
        </Door>
      );
    case 'password':
      return (
        <Door back={() => setStep('name')}>
          <Ask key="password" title="Your password" sub={as} label="Password" placeholder="Password" {...oldSecret} go="Sign in" uiId="phone.pair.signin" onGo={v => (v ? signIn(v) : WORDS.noPassword)} />
        </Door>
      );
    case 'confirm':
      return (
        <Door back={leave}>
          <Tell title="Sign this TV in?" sub={`${who} shows this code. It gets in as ${me?.name || 'you'}.`}>
            <Code>{code}</Code>
            <Next label="Yes, sign it in" uiId="phone.pair.approve" busy={busy} onPress={approve} />
            {wrong ? <Say>{wrong}</Say> : null}
            <Links links={[{label: "That's not my TV", uiId: 'phone.pair.ignore', onPress: leave}]} />
          </Tell>
        </Door>
      );
  }
}
