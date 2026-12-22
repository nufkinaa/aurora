// Choosing a new password: typed once if it was in plain sight, once more if it was not.
import React, {useState} from 'react';
import {newPasswordProblem} from '../authFlow';
import {PASSWORD_HELP, passwordStrength} from '../passRules';
import {Ask, useBack} from './door';

export default function NewPasswordAsk({title, sub, personal, current, go, goId, onSave, children, under}: {
  title: string;
  sub?: string | null;
  // names that make a password weak
  personal: Array<string | null | undefined>;
  // the one that ends, when this TV knows it
  current?: string | null;
  go: string;
  goId?: string; // [analytics]
  // answers with what is wrong, or nothing
  onSave: (password: string) => Promise<string | null | void>;
  children?: React.ReactNode;
  under?: React.ReactNode;
}) {
  const [fresh, setFresh] = useState('');
  const [again, setAgain] = useState('');
  const [twice, setTwice] = useState(false);
  const first = () => {
    setTwice(false);
    setAgain('');
  };
  useBack(twice ? first : null);
  const same = {secret: true, label: 'New password', textContentType: 'newPassword', autoComplete: 'new-password', maxLength: 128} as const;
  if (twice) {
    return (
      <Ask {...same} key="again" title="Once more, to be sure" value={again} onChange={setAgain} go={go} goId={goId} onGo={v => newPasswordProblem(fresh, v, current) || onSave(fresh)} under={under}>
        {children}
      </Ask>
    );
  }
  return (
    <Ask
      {...same}
      key="fresh"
      title={title}
      sub={sub}
      note={fresh ? `${passwordStrength(fresh, personal).label}` : PASSWORD_HELP}
      value={fresh}
      onChange={setFresh}
      go={go}
      goId={goId}
      onGo={(v, seen) => {
        const bad = newPasswordProblem(v, undefined, current);
        if (bad) return bad;
        if (seen) return onSave(v);
        setTwice(true);
      }}
      under={under}>
      {children}
    </Ask>
  );
}
