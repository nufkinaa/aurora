// A new password is due before going on: the admin asked for one, or a profile that signs in with Google
// has none yet. The server is what forces it (src/lib/resetgate.js): until it is saved it answers nothing
// but the few routes used here. Back does nothing; "Sign out" is the only other way off this page, and
// AppRoot brings it back at the next start.
import React, {useEffect, useState} from 'react';
import Btn from '../components/Btn';
import {api, ApiError} from '../api';
import {adminWord, cap, WORDS} from '../authFlow';
import {newPasswordMode, saveRefusal} from '../newPassword';
import ChooseSecret, {passwordRules} from './ChooseSecret';
import {Ask, Door, useBack} from './door';

type Me = {passwordSetup?: boolean; resetProfile?: {id: string; name: string} | null};

export default function NewPassword({profileId, current, onDone, onSignOut}: {
  profileId: string;
  // The password just typed to get in; null when this TV never saw one (the phone's code, Google).
  current: string | null;
  // This TV's fresh unlock (null when none could be had: the session carries on) and session.
  onDone: (token: string | null, session: string | null) => void;
  onSignOut: () => void;
}) {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  // Google said on this TV just now who they are: the server takes the new password without the old one
  const [proven, setProven] = useState(false);
  const [admin, setAdmin] = useState('the admin');
  // the old password, when it has to be asked for, and that it was
  const [old, setOld] = useState('');
  const [oldGiven, setOldGiven] = useState(false);
  const [oldWrong, setOldWrong] = useState('');
  const {mode, askCurrent: hasOld} = newPasswordMode(current, me);
  const askCurrent = hasOld && !proven;
  const name = me?.resetProfile && me.resetProfile.id === profileId ? me.resetProfile.name : '';
  useBack(() => {});

  useEffect(() => {
    let live = true;
    api
      .serverInfo()
      .then(i => live && setAdmin(adminWord(i.adminName)))
      .catch(() => {});
    Promise.all([api.me().catch(() => null), typeof current === 'string' ? null : api.passwordOptions().catch(() => null)]).then(([r, o]) => {
      if (!live) return;
      setProven(o?.needsCurrent === false);
      setMe(r as Me | null);
    });
    return () => {
      live = false;
    };
  }, [profileId, current]);

  const knows = askCurrent ? old : current;
  const save = async (fresh: string) => {
    let token: string | null = null;
    let session: string | null = null;
    try {
      const saved = mode === 'setup' || proven ? await api.changePassword(fresh) : await api.setPassword(profileId, fresh, knows as string);
      token = saved?.token || null;
      session = saved?.session || null;
    } catch (e) {
      const no = saveRefusal(e instanceof ApiError ? e : null, admin);
      if (no.field !== 'current') return no.words;
      if (!hasOld) return 'This sign-in has ended. Sign out, then sign in again.';
      // (it took them longer than the proof lasts: now it is asked for)
      setOldWrong(proven ? '' : no.words);
      setProven(false);
      setOldGiven(false);
      return;
    }
    // Saved, but without this TV's fresh credentials (the server no longer owed one): every unlock of the
    // profile has just ended, this TV's with it.
    if (!token) {
      try {
        const r = await api.unlock(profileId, fresh);
        token = r.token || null;
        session = session || r.session || null;
      } catch {}
    }
    if (!token) {
      try {
        token = (await api.profileTokenFromSession()).token || null;
      } catch {}
    }
    onDone(token, session);
  };

  const forWhom = `${cap(admin)} asked for a new one${name ? ` for ${name}` : ''}.`;
  const out = <Btn uiId="newpassword.signout" label="Sign out" onPress={onSignOut} />;
  return (
    <Door>
      {mode === 'loading' ? null : askCurrent && !oldGiven ? (
        <Ask
          key="old"
          title="Your password now"
          sub={`${forWhom} First the one you have.`}
          label="Password"
          secret
          value={old}
          onChange={v => {
            setOld(v);
            setOldWrong('');
          }}
          wrong={oldWrong}
          textContentType="password"
          autoComplete="current-password"
          go="Continue"
          onGo={v => {
            if (!v) return WORDS.noPassword;
            setOldGiven(true);
          }}>
          {out}
        </Ask>
      ) : (
        <ChooseSecret
          title={mode === 'setup' ? 'Choose a password' : 'Choose a new password'}
          sub={mode === 'setup' ? "You sign in with Google. A password lets you in where Google can't." : forWhom}
          rules={passwordRules([name], mode === 'setup' ? null : knows)}
          go="Save"
          uiId="newpassword.submit"
          onSave={save}>
          {out}
        </ChooseSecret>
      )}
    </Door>
  );
}
