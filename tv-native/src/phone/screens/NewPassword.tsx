// A new password is due before going on: the admin asked for one, or a profile that signs in with Google has
// none yet. The server is what forces it; Back does nothing here, and "Sign out" is the only other way off
// this page. The TV's page (../../screens/NewPassword.tsx) on the phone's door, by the same rules.
import React, {useEffect, useState} from 'react';
import {api, ApiError} from '../../api';
import {adminWord, cap, newPasswordProblem, WORDS} from '../../authFlow';
import {newPasswordMode, saveRefusal} from '../../newPassword';
import {Ask, Door, newSecret, oldSecret, Tell} from '../auth/Door';
import {isPasswordSetup} from '../auth/state';

type Me = {passwordSetup?: boolean; resetProfile?: {id: string; name: string} | null};
type Props = {
  profileId: string;
  /** the password just typed to get in; null when this phone never saw one (Google, a code) */
  current: string | null;
  /** this phone's fresh unlock (null: the session carries on) and session */
  onDone: (token: string | null, session: string | null) => void;
  onSignOut: () => void;
};
const PATIENCE = 3000;

export default function NewPassword({profileId, current, onDone, onSignOut}: Props) {
  const [me, setMe] = useState<Me | null | undefined>(isPasswordSetup(profileId) ? {passwordSetup: true} : undefined);
  const [admin, setAdmin] = useState('the admin');
  // whether the server wants the old one (undefined until it has said); what was typed for it
  const [trusted, setTrusted] = useState<boolean | undefined>(typeof current === 'string' ? false : undefined);
  const [old, setOld] = useState<string | null>(null);
  const [wrong, setWrong] = useState('');
  useEffect(() => {
    let live = true;
    api
      .serverInfo()
      .then(i => live && setAdmin(adminWord(i.adminName)))
      .catch(() => {});
    api
      .me()
      .then(r => live && setMe(was => ({...was, ...(r as Me)})))
      .catch(() => live && setMe(was => was || null));
    // (asked before a question is drawn, so that it never changes under somebody's fingers)
    const slow = setTimeout(() => {
      setMe(was => was || null);
      setTrusted(was => was || false);
    }, PATIENCE);
    if (typeof current !== 'string')
      api
        .passwordOptions()
        .then(o => live && setTrusted(o.needsCurrent === false))
        .catch(() => live && setTrusted(false));
    return () => {
      live = false;
      clearTimeout(slow);
    };
  }, [profileId, current]);

  const {mode, askCurrent} = newPasswordMode(current, me);
  const setup = mode === 'setup';
  const wantsOld = askCurrent && !trusted;
  const knows = wantsOld ? old : current;
  const name = me?.resetProfile?.id === profileId ? me.resetProfile.name : '';

  const save = async (fresh: string) => {
    const bad = newPasswordProblem(fresh, undefined, setup ? null : knows);
    if (bad) return bad;
    let token: string | null = null;
    let session: string | null = null;
    try {
      const saved = setup || typeof knows !== 'string' ? await api.changePassword(fresh) : await api.setPassword(profileId, fresh, knows);
      token = saved?.token || null;
      session = saved?.session || null;
    } catch (e) {
      const no = saveRefusal(e instanceof ApiError ? e : null, admin);
      if (no.field !== 'current') return no.words;
      if (typeof current === 'string') return 'This sign-in has ended. Sign out, then sign in again.';
      setTrusted(false);
      setWrong(wantsOld ? no.words : '');
      setOld(null);
      return;
    }
    // Saved, but without this phone's fresh credentials: every unlock of the profile has just ended, this
    // one's with it.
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

  const why = `${cap(admin)} asked for a new one${name ? ` for ${name}` : ''}.`;
  return (
    <Door back={null} foot={{label: 'Sign out', uiId: 'newpassword.signout', onPress: onSignOut}}>
      {mode === 'loading' || (askCurrent && trusted === undefined) ? (
        <Tell title="One moment" />
      ) : wantsOld && old === null ? (
        <Ask
          key="old"
          title="Your password now"
          sub={`${why} First the one you have.`}
          {...oldSecret}
          wrong={wrong}
          onChange={() => wrong && setWrong('')}
          onGo={v => {
            if (!v) return WORDS.noPassword;
            setOld(v);
          }}
        />
      ) : (
        <Ask
          key="new"
          title={setup ? 'Choose a password' : 'Choose a new password'}
          sub={setup ? "You sign in with Google. A password lets you in where Google can't." : why}
          {...newSecret(() => [name])}
          go="Save"
          uiId="newpassword.submit"
          onGo={save}
        />
      )}
    </Door>
  );
}
