// A forgotten password: an emailed link where the server can send one, else a message to the admin; Google,
// or a code from the admin. Every way ends in choosing a new one here, which signs this phone in.
import React, {useEffect, useRef, useState} from 'react';
import {ActivityIndicator, AppState, Keyboard} from 'react-native';
import {api, ApiError, Profile, ResetOptions, SigninResult} from '../../api';
import {cap, normalizeCode, refusalWords, RESET_POLL_MS, resetStatusNext, WORDS} from '../../authFlow';
import {passwordProblem} from '../../passRules';
import Line from '../ui/Line';
import {colors} from '../theme';
import {Ask, Door, Links, nameField, newSecret, Next, Say, Tell, Wait} from './Door';

const TITLE = 'Forgot your password?';
type Step = {v: 'mail'} | {v: 'mailed'} | {v: 'admin'} | {v: 'wait'; ticket: string} | {v: 'who'} | {v: 'code'};

type Props = {
  admin: string;
  /** what this server can do; null while it is asked */
  ways: ResetOptions | null;
  /** the face it is for, else what was typed to sign in */
  profile: Profile | null;
  as: string;
  wrong?: string;
  onGoogle: (() => void) | null;
  onToken: (token: string, name: string) => void;
  onExit: () => void;
};

export default function Forgot({admin, ways, profile, as, wrong: wrongFirst = '', onGoogle, onToken, onExit}: Props) {
  const [step, setStep] = useState<Step | null>(null); // (null: the first page, whichever that is here)
  const [who, setWho] = useState(as);
  const [wrong, setWrong] = useState(wrongFirst);
  const [busy, setBusy] = useState(false);
  const at = step?.v || (ways ? (ways.email ? 'mail' : 'admin') : null);
  const go = (to: Step | null) => {
    if (to && to.v !== 'who' && to.v !== 'code') Keyboard.dismiss(); // (the page it opens has no field)
    setWrong('');
    setStep(to);
  };
  const first = () => go(null);
  const said = (v: string) => {
    setWho(v.trim());
    if (wrong) setWrong('');
  };
  const words = (e: unknown, where: 'resetRequest' | 'resetCode') => refusalWords(e instanceof ApiError ? e : null, where, admin).words;
  const askAdmin = async (name: string) => {
    try {
      go({v: 'wait', ticket: (await api.resetRequest(profile ? {profileId: profile.id} : name)).ticket});
    } catch (e) {
      return words(e, 'resetRequest');
    }
  };
  const haveCode = {label: `I have a code from ${admin}`, uiId: 'signin.reset.code', onPress: () => go(profile || who ? {v: 'code'} : {v: 'who'})};
  const byGoogle = onGoogle && {label: 'Use Google', uiId: 'phone.reset.google', onPress: onGoogle};

  switch (at) {
    case null:
      return (
        <Door back={onExit}>
          <Tell title={TITLE}>
            <ActivityIndicator color={colors.textDim} style={SPIN} />
          </Tell>
        </Door>
      );
    case 'mail':
      return (
        <Door back={onExit}>
          <Ask
            key="mail"
            title={TITLE}
            sub="We send you a link to choose a new one."
            label="Your email or username"
            placeholder="Your email"
            start={who}
            {...nameField}
            keyboardType="email-address"
            wrong={wrong}
            onChange={said}
            uiId="phone.reset.email.send"
            onGo={async v => {
              if (!v.trim()) return 'Type your email.';
              try {
                await api.resetEmail(v.trim());
                go({v: 'mailed'});
              } catch (e) {
                return words(e, 'resetRequest');
              }
            }}>
            <Links links={[byGoogle, {label: `No email? Ask ${admin}`, uiId: 'phone.reset.admin', onPress: () => go({v: 'admin'})}, haveCode]} />
          </Ask>
        </Door>
      );
    case 'mailed':
      return (
        <Door back={first}>
          <Tell title="Check your email" sub={`If there is a profile with ${who}, a link is on its way. It works for 30 minutes.`}>
            <Next label="Done" uiId="phone.reset.email.done" onPress={onExit} />
          </Tell>
        </Door>
      );
    case 'admin': {
      const sub = `${cap(admin)} gets a message. After a yes, you choose a new one right here.`;
      const links = <Links links={ways?.email ? [haveCode] : [byGoogle, haveCode]} />;
      return (
        <Door back={ways?.email ? first : onExit}>
          {profile ? (
            <Tell title={TITLE} sub={sub}>
              <Next
                label={`Ask ${admin}`}
                uiId="phone.reset.admin.send"
                busy={busy}
                onPress={async () => {
                  setBusy(true);
                  setWrong((await askAdmin('')) || '');
                  setBusy(false);
                }}
              />
              {wrong ? <Say>{wrong}</Say> : null}
              {links}
            </Tell>
          ) : (
            <Ask
              key="admin"
              title={TITLE}
              sub={sub}
              label="Your username or email"
              placeholder="Username or email"
              start={who}
              {...nameField}
              wrong={wrong}
              onChange={said}
              uiId="phone.reset.admin.send"
              onGo={v => (v.trim() ? askAdmin(v.trim()) : WORDS.noIdentifier)}>
              {links}
            </Ask>
          )}
        </Door>
      );
    }
    case 'wait':
      return (
        <Door back={first}>
          <Tell title={`${cap(admin)} has your message`} sub="Keep this page open. When it's approved you choose a new password here.">
            <Waiting ticket={(step as {ticket: string}).ticket} admin={admin} onToken={onToken} />
            <Links links={[haveCode]} />
          </Tell>
        </Door>
      );
    case 'who':
      return (
        <Door back={first}>
          <Ask
            key="who"
            title="Who are you?"
            label="Your username or email"
            placeholder="Username or email"
            {...nameField}
            onGo={v => {
              if (!v.trim()) return WORDS.noIdentifier;
              said(v);
              go({v: 'code'});
            }}
          />
        </Door>
      );
    case 'code':
      return (
        <Door back={first}>
          <Ask
            key="code"
            title="The code"
            sub={`${cap(admin)} can give you one. It works once, for 30 minutes.`}
            placeholder="K7M4-Q2PX"
            code
            clean={v => v.toUpperCase()}
            autoCapitalize="characters"
            keyboardType="visible-password"
            autoComplete="one-time-code"
            importantForAutofill="no"
            maxLength={(ways?.codeLength || 8) + 4}
            uiId="phone.reset.code.send"
            onGo={async v => {
              if (!normalizeCode(v)) return WORDS.noCode;
              try {
                const r = await api.resetWithCode(profile ? {profileId: profile.id} : who, normalizeCode(v));
                onToken(r.token, r.name || '');
              } catch (e) {
                return words(e, 'resetCode');
              }
            }}
          />
        </Door>
      );
  }
}
const SPIN = {marginTop: 34};

/** Asks every few seconds whether the admin has said yes, while the app is in front. */
function Waiting({ticket, admin, onToken}: {ticket: string; admin: string; onToken: (token: string, name: string) => void}) {
  const [ended, setEnded] = useState('');
  const got = useRef(onToken);
  got.current = onToken;
  useEffect(() => {
    let live = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      live = false;
      clearTimeout(t);
    };
    const end = (words: string) => {
      stop();
      setEnded(words);
    };
    const later = (ms: number) => {
      clearTimeout(t);
      if (live && AppState.currentState === 'active') t = setTimeout(look, ms);
    };
    const look = async () => {
      let wait = RESET_POLL_MS;
      try {
        const st = await api.resetStatus(ticket);
        if (!live) return;
        const next = resetStatusNext(st);
        if (next.next === 'stop') return end(next.words(admin));
        if (next.next === 'approved') {
          stop();
          return got.current(next.token, st.name || '');
        }
      } catch (e) {
        if (!live) return;
        // asked too often: the server says how long to wait. No answer at all: keep asking.
        if (e instanceof ApiError && e.status === 429) wait = Math.max(wait, (e.retryAfter || 10) * 1000);
        else if (e instanceof ApiError && e.status) return end(refusalWords(e, 'resetRequest', admin).words);
      }
      later(wait);
    };
    later(RESET_POLL_MS);
    const sub = AppState.addEventListener('change', () => later(300));
    return () => {
      stop();
      sub.remove();
    };
  }, [ticket, admin]);
  return ended ? <Say>{ended}</Say> : <Wait>Waiting for a yes</Wait>;
}

/** Choosing the new password; saving it signs this phone in. */
export function NewSecret({token, name, admin, onSaved, onBack}: {token: string; name: string; admin: string; onSaved: (r: SigninResult) => boolean; onBack: () => void}) {
  const [others, setOthers] = useState(true);
  const [spent, setSpent] = useState(false);
  return (
    <Door back={onBack}>
      {spent ? (
        <Tell title="This has ended" sub="Start again, it takes a minute.">
          <Next label="Start again" uiId="phone.reset.restart" onPress={onBack} />
        </Tell>
      ) : (
        <Ask
          key="new"
          title="Choose a new password"
          sub={name ? `For ${name}` : null}
          {...newSecret(() => [name])}
          go="Save and sign in"
          uiId="phone.reset.save"
          onGo={async v => {
            const bad = passwordProblem(v);
            if (bad) return bad;
            try {
              return onSaved(await api.resetComplete(token, v, others)) ? null : "That didn't work. Try again.";
            } catch (e) {
              const err = e instanceof ApiError ? e : null;
              if (err && (err.status === 410 || err.code === 'expired' || err.code === 'used')) return setSpent(true);
              return refusalWords(err, 'resetComplete', admin).words;
            }
          }}>
          <Line last label="Sign out everywhere else" on={others} uiId="phone.reset.signoutothers" onPress={() => setOthers(o => !o)} />
        </Ask>
      )}
    </Door>
  );
}
