// Asking for a profile: a name, a way to sign in, a password, a word to the admin. One question at a time;
// a refusal goes back to the question it is about.
import React, {useRef, useState} from 'react';
import {Keyboard} from 'react-native';
import {api, ApiError, getAuthMode} from '../../api';
import {cap, refusalWords} from '../../authFlow';
import {passwordProblem} from '../../passRules';
import {Ask, Door, Links, nameField, newSecret, Next, Tell} from './Door';

/** What Google has already said about whoever asks. */
export type FromGoogle = {pollId: string; email: string; name: string};
type Step = 'name' | 'how' | 'password' | 'note' | 'sent';

type Props = {
  admin: string;
  google?: FromGoogle;
  googleButton: React.ReactNode;
  wrong?: string;
  onBack: () => void;
  /** "I have a profile" (left out where the faces are behind this page) */
  onHaveOne: (() => void) | null;
};

const EMAIL = {keyboardType: 'email-address', autoComplete: 'email', textContentType: 'emailAddress', maxLength: 80} as const;
const NEW_NAME = {...nameField, autoComplete: 'username-new', maxLength: 24} as const;

export default function AskForProfile({admin, google, googleButton, wrong: wrongFirst = '', onBack, onHaveOne}: Props) {
  const want = useRef({name: (google?.name || '').slice(0, 24), email: '', username: '', password: '', note: ''}).current;
  const [step, setStep] = useState<Step>('name');
  const [byName, setByName] = useState(false);
  const [wrong, setWrong] = useState(wrongFirst);
  const go = (to: Step, say = '') => {
    setWrong(say);
    setStep(to);
  };
  const quiet = () => wrong && setWrong('');

  const send = async (note: string) => {
    want.note = note.trim();
    try {
      await api.signup({name: want.name, username: want.username, email: google ? '' : want.email, password: want.password, note: want.note, pollId: google?.pollId});
      Keyboard.dismiss();
      go('sent');
    } catch (e) {
      const err = e instanceof ApiError ? e : null;
      const {words} = refusalWords(err, 'google', admin);
      const at = err?.field;
      if (at === 'name' || at === 'password') go(at, words);
      else if ((at === 'username' || at === 'email') && !google) {
        setByName(at === 'username');
        go('how', words);
      } else return words;
    }
  };

  if (step === 'name')
    return (
      <Door back={onBack} foot={onHaveOne && {label: 'I have a profile. Sign in', uiId: 'signin.tab.signin', onPress: onHaveOne}}>
        <Ask
          key="name"
          title="What's your name?"
          start={want.name}
          note="Everybody here sees it under your face."
          maxLength={24}
          autoCapitalize="words"
          autoComplete="name"
          textContentType="name"
          autoFocus={false}
          wrong={wrong}
          onChange={quiet}
          onGo={v => {
            want.name = v.trim();
            if (!want.name) return 'Type your name.';
            go(google ? 'password' : 'how');
          }}>
          {google ? null : googleButton}
        </Ask>
      </Door>
    );
  if (step === 'how') {
    // (one of the two is enough; the email can also bring a new password)
    const swap = () => {
      want.email = want.username = '';
      setWrong('');
      setByName(b => !b);
    };
    return (
      <Door back={() => go('name')}>
        <Ask
          key={byName ? 'username' : 'email'}
          title={byName ? 'Pick a username' : 'Your email'}
          sub={byName ? 'You sign in with it.' : 'You sign in with it, and it gets you back in if you forget your password.'}
          start={byName ? want.username : want.email}
          placeholder={byName ? '' : 'you@example.com'}
          note={byName ? 'Letters and numbers.' : ''}
          {...(byName ? NEW_NAME : EMAIL)}
          wrong={wrong}
          onChange={quiet}
          onGo={v => {
            const said = v.trim();
            if (!said) return byName ? 'Type a username.' : 'Type your email.';
            if (!byName && !/^\S+@\S+\.\S+$/.test(said)) return "That doesn't look like an email.";
            want[byName ? 'username' : 'email'] = said;
            go('password');
          }}>
          <Links links={[{label: byName ? 'Use my email' : 'No email? Pick a username', onPress: swap}]} />
        </Ask>
      </Door>
    );
  }
  if (step === 'password')
    return (
      <Door back={() => go(google ? 'name' : 'how')}>
        <Ask
          key="password"
          title="Choose a password"
          sub={google ? "For devices where you can't use Google." : null}
          start={want.password}
          {...newSecret(() => [want.name, want.username, want.email, google?.email])}
          wrong={wrong}
          onChange={quiet}
          onGo={v => {
            const bad = passwordProblem(v);
            if (bad) return bad;
            want.password = v;
            go('note');
          }}
        />
      </Door>
    );
  if (step === 'note')
    return (
      <Door back={() => go('password')}>
        <Ask
          key="note"
          title={`A word to ${admin}?`}
          sub="So it's clear who is asking. You can leave it empty."
          start={want.note}
          placeholder="It's Dana, from upstairs"
          autoCapitalize="sentences"
          autoCorrect
          importantForAutofill="no"
          maxLength={200}
          returnKeyType="send"
          word="Send"
          uiId="phone.request.send"
          onChange={v => void (want.note = v)}
          onGo={send}
        />
      </Door>
    );
  return (
    <Door back={onBack}>
      <Tell
        title={`${cap(admin)} has your request`}
        sub={getAuthMode() === 'closed' ? `Once it's approved, sign in here with ${google ? 'Google or ' : ''}what you just chose.` : "Once it's approved, your face is here on the first page."}>
        <Next label="Done" uiId="phone.auth.sent.done" onPress={onBack} />
      </Tell>
    </Door>
  );
}
