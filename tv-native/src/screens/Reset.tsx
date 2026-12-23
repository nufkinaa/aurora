// A forgotten password: every way to a new one without the old one. An emailed link, Google, a yes from the
// admin or a code from them. Each ends in choosing the new password here, which signs this TV in.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {View} from 'react-native';
import {again} from '../again';
import Btn from '../components/Btn';
import Line from '../components/Line';
import {api, ApiError, ResetOptions, SigninResult} from '../api';
import {adminWord, cap, noAnswer, normalizeCode, refusalWords, RESET_POLL_MS, resetBack, resetStatusNext, ResetStep, ResetWay, resetWays, WORDS} from '../authFlow';
import ChooseSecret, {passwordRules} from './ChooseSecret';
import {Ask, Door, Tell, useBack} from './door';
import GoogleDevice from './GoogleDevice';

export type Who = string | {profileId: string; name: string};

/** The same, as a page of its own (from "Who's watching?"): it finds out by itself what the server offers. */
export function ResetScreen({who, onSignedIn, onExit}: {who: Who; onSignedIn: (r: SigninResult) => void; onExit: () => void}) {
  const [info, setInfo] = useState({admin: 'the admin', googleDevice: false});
  useEffect(() => {
    let live = true;
    again(() => api.serverInfo(), () => live)
      .then(i => live && setInfo({admin: adminWord(i.adminName), googleDevice: !!i.googleDevice}))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return (
    <Door>
      <Reset admin={info.admin} googleDevice={info.googleDevice} who={who} onSignedIn={onSignedIn} onExit={onExit} />
    </Door>
  );
}

export default function Reset({admin, googleDevice, who, onSignedIn, onExit}: {
  admin: string;
  // Google's code page can run on this server
  googleDevice: boolean;
  // whose: what was typed to sign in ('' asks for it), or the face that was pressed
  who: Who;
  onSignedIn: (r: SigninResult) => void;
  onExit: () => void;
}) {
  const asked = who === '';
  const [step, setStep] = useState<ResetStep>(asked ? 'who' : 'choose');
  const [came, setCame] = useState<ResetStep | null>(null); // where the code was asked from
  const [typed, setTyped] = useState('');
  const [mail, setMail] = useState('');
  const [code, setCode] = useState('');
  const [options, setOptions] = useState<ResetOptions | null>(null);
  const [token, setToken] = useState<{token: string; name: string} | null>(null);
  const [ticket, setTicket] = useState('');
  const [others, setOthers] = useState(true);
  const [spent, setSpent] = useState(false);
  const [last, setLast] = useState<ResetWay | null>(null);
  const [wrong, setWrong] = useState('');
  const [busy, setBusy] = useState(false);
  const target = asked ? typed.trim() : who;
  const target_ = typeof target === 'string' ? target : {profileId: target.profileId};

  useEffect(() => {
    let live = true;
    // (with no answer the admin is offered at once, and keeps the focus when the other ways come in above)
    const onlyAdmin = () => {
      if (!live) return;
      setLast(l => l || 'admin');
      setOptions({google: false, email: false, admin: true});
    };
    again(() => api.resetOptions(), () => live, onlyAdmin).then(o => live && setOptions(o), onlyAdmin);
    return () => {
      live = false;
    };
  }, []);

  // An answer that comes once the page has moved on (Back, on a slow line) takes nobody anywhere.
  const turn = useRef(0);
  const go = useCallback((to: ResetStep, from: ResetStep | null = null) => {
    turn.current++;
    setBusy(false);
    setCame(from);
    setWrong('');
    setStep(to);
  }, []);
  const back = useCallback(() => {
    const to = resetBack(step, asked, came);
    if (!to) return onExit();
    setToken(null);
    setSpent(false);
    go(to);
  }, [step, asked, came, onExit, go]);
  useBack(back);

  const words = (e: unknown, where: 'resetRequest' | 'resetCode' | 'resetComplete') => refusalWords(e instanceof ApiError ? e : null, where, admin).words;
  const gotToken = useCallback(
    (t: string, name: string) => {
      setToken({token: t, name});
      go('newPassword');
    },
    [go],
  );
  const sendMail = async (to: string) => {
    const at = turn.current;
    try {
      await api.resetEmail(to);
      if (at !== turn.current) return;
      setMail(to);
      go('emailSent');
    } catch (e) {
      return words(e, 'resetRequest');
    }
  };
  // (a press that has to ask the server first stays on the list, and says there what went wrong)
  const choose = async (w: ResetWay) => {
    if (busy) return;
    setLast(w);
    setWrong('');
    if (w === 'google') return go('google');
    if (w === 'code') return go('code');
    if (w === 'email' && typeof target !== 'string') return go('email');
    setBusy(true);
    const at = turn.current;
    let bad: string | void = undefined;
    if (w === 'email') bad = await sendMail(target as string);
    else {
      try {
        const {ticket: t} = await api.resetRequest(target_);
        if (at !== turn.current) return;
        setTicket(t);
        go('adminWait');
      } catch (e) {
        bad = words(e, 'resetRequest');
      }
    }
    if (at !== turn.current) return;
    setWrong(bad || '');
    setBusy(false);
  };

  if (step === 'who') {
    return (
      <Ask
        key="who"
        title="Forgot your password?"
        label="Username or email"
        value={typed}
        onChange={setTyped}
        keyboardType="email-address"
        maxLength={80}
        go="Continue"
        onGo={v => {
          if (!v.trim()) return WORDS.noIdentifier;
          go('choose');
        }}
      />
    );
  }
  if (step === 'choose') {
    const lines: Record<ResetWay, {label: string; sub: string}> = {
      email: {label: 'Email me a link', sub: 'It works for 30 minutes.'},
      google: {label: 'Use Google', sub: 'If you sign in with it.'},
      admin: {label: `Ask ${admin}`, sub: 'After a yes, you choose a new one right here.'},
      code: {label: `I have a code from ${admin}`, sub: 'It works once.'},
    };
    const ways = options ? resetWays({...options, google: options.google && googleDevice}) : [];
    return (
      <Tell key="choose" title="Forgot your password?" sub={typeof target === 'string' ? target : target.name} wrong={wrong} waiting={options ? null : 'One moment'}>
        <View style={{alignSelf: 'stretch', width: 440}}>
          {ways.map((w, i) => (
            <Line key={w} uiId="reset.way" {...lines[w]} focus={last ? last === w : i === 0} onPress={() => choose(w)} />
          ))}
          {options ? <Line uiId="reset.back" label="Back" onPress={back} /> : null}
        </View>
      </Tell>
    );
  }
  if (step === 'google') {
    return <GoogleDevice intent="reset" onBack={back} onOutcome={next => next.next === 'reset' && gotToken(next.token, next.name)} />;
  }
  if (step === 'adminWait') {
    return <AdminWait admin={admin} ticket={ticket} onApproved={gotToken} onCode={() => go('code', 'adminWait')} onBack={back} />;
  }
  if (step === 'code') {
    return (
      <Ask
        key="code"
        title="The code"
        sub={`${cap(admin)} can give you one. It works once, for 30 minutes.`}
        label="K7M4-Q2PX"
        value={code}
        onChange={v => setCode(v.toUpperCase())}
        autoCapitalize="characters"
        keyboardType="visible-password"
        autoComplete="one-time-code"
        maxLength={(options?.codeLength || 8) + 4}
        go="Continue"
        uiId="reset.code.send"
        onGo={async v => {
          if (!normalizeCode(v)) return WORDS.noCode;
          try {
            const r = await api.resetWithCode(target_, normalizeCode(v));
            gotToken(r.token, r.name || '');
          } catch (e) {
            return words(e, 'resetCode');
          }
        }}
      />
    );
  }
  if (step === 'email') {
    return (
      <Ask
        key="email"
        title="Your email"
        sub="The one on your profile. We send a link to it."
        label="Username or email"
        value={mail}
        onChange={setMail}
        keyboardType="email-address"
        maxLength={80}
        go="Send"
        uiId="reset.email.send"
        onGo={v => (v.trim() ? sendMail(v.trim()) : WORDS.noIdentifier)}
      />
    );
  }
  if (step === 'emailSent') {
    return (
      <Tell title="Check your email" sub={`If there is a profile with ${mail}, a link is on its way. It works for 30 minutes. Then sign in here with the new password.`}>
        <Btn uiId="reset.email.done" primary label="Done" hasTVPreferredFocus onPress={onExit} />
      </Tell>
    );
  }
  if (!token) return null;
  if (spent) {
    return (
      <Tell title="This has ended" sub="Start again, it takes a minute.">
        <Btn uiId="reset.new.restart" primary label="Start again" hasTVPreferredFocus onPress={back} />
      </Tell>
    );
  }
  return (
    <ChooseSecret
      title="Choose a new password"
      sub={token.name ? `For ${token.name}` : null}
      rules={passwordRules([token.name])}
      go="Save and sign in"
      uiId="reset.new.save"
      onSave={async pw => {
        try {
          onSignedIn(await api.resetComplete(token.token, pw, others));
        } catch (e) {
          const err = e instanceof ApiError ? e : null;
          if (err && (err.status === 410 || err.code === 'expired' || err.code === 'used')) return setSpent(true);
          return words(e, 'resetComplete');
        }
      }}
      under={
        <View style={{alignSelf: 'stretch', marginTop: 14}}>
          <Line uiId="reset.new.others" label="Sign out everywhere else" on={others} onPress={() => setOthers(v => !v)} />
        </View>
      }
    />
  );
}

function AdminWait({admin, ticket, onApproved, onCode, onBack}: {admin: string; ticket: string; onApproved: (token: string, name: string) => void; onCode: () => void; onBack: () => void}) {
  const [ended, setEnded] = useState('');
  const [offline, setOffline] = useState(false);
  const approved = useRef(onApproved);
  approved.current = onApproved;
  useEffect(() => {
    let live = true;
    let t: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      let wait = RESET_POLL_MS;
      try {
        const s = await api.resetStatus(ticket);
        if (!live) return;
        setOffline(false);
        const n = resetStatusNext(s);
        if (n.next === 'approved') return approved.current(n.token, s.name || '');
        if (n.next === 'stop') return setEnded(n.words(admin));
      } catch (e) {
        if (!live) return;
        // asked too often: the server says how long to wait. No answer, or that it starts again (the request is
        // kept): keep asking.
        if (e instanceof ApiError && e.status === 429) wait = Math.max(wait, (e.retryAfter || 10) * 1000);
        else if (noAnswer(e)) setOffline(true);
        else return setEnded(refusalWords(e as ApiError, 'resetRequest', admin).words);
      }
      t = setTimeout(tick, wait);
    };
    t = setTimeout(tick, RESET_POLL_MS);
    return () => {
      live = false;
      if (t) clearTimeout(t);
    };
  }, [ticket, admin]);
  return (
    <Tell
      title={`${cap(admin)} has your message`}
      sub={ended ? null : "Keep this page open. When it's approved you choose a new password here."}
      wrong={ended}
      waiting={offline ? WORDS.offline : 'Waiting for a yes'}>
      <Btn uiId="reset.admin.waitback" label="Back" hasTVPreferredFocus onPress={onBack} />
      <Btn uiId="reset.admin.code" label={`I have a code from ${admin}`} onPress={onCode} />
    </Tell>
  );
}
