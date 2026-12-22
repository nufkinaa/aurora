// Choosing a password or a passcode: typed once if it was in plain sight, once more if it was not.
import React, {useState} from 'react';
import {TextInput} from 'react-native';
import {newPasswordProblem} from '../authFlow';
import {PASSWORD_HELP, passwordStrength} from '../passRules';
import {Ask, useBack} from './door';

type Rules = {
  label: string;
  // `again` is there the second time
  problem: (v: string, again?: string) => string | null;
  note: (v: string) => string;
  clean?: (v: string) => string;
  input: Partial<React.ComponentProps<typeof TextInput>>;
};

/** `personal`: names that make a password weak. `current`: the one that ends, when this TV knows it. */
export const passwordRules = (personal: Array<string | null | undefined>, current?: string | null): Rules => ({
  label: 'New password',
  problem: (v, again) => newPasswordProblem(v, again, current),
  note: v => (v ? passwordStrength(v, personal).label : PASSWORD_HELP),
  input: {textContentType: 'newPassword', autoComplete: 'new-password', maxLength: 128},
});

export default function ChooseSecret({title, sub, rules, go, uiId, onSave, children, under}: {
  title: string;
  sub?: string | null;
  rules: Rules;
  go: string;
  uiId?: string; // [analytics]
  // answers with what is wrong, or nothing
  onSave: (secret: string) => Promise<string | null | void>;
  children?: React.ReactNode;
  under?: React.ReactNode;
}) {
  const [fresh, setFresh] = useState('');
  const [again, setAgain] = useState('');
  const [twice, setTwice] = useState(false);
  useBack(
    twice
      ? () => {
          setTwice(false);
          setAgain('');
        }
      : null,
  );
  const clean = rules.clean || (v => v);
  const same = {...rules.input, secret: true, label: rules.label, go, uiId, under, children};
  return twice ? (
    <Ask {...same} key="again" title="Once more, to be sure" value={again} onChange={v => setAgain(clean(v))} onGo={v => rules.problem(fresh, v) || onSave(fresh)} />
  ) : (
    <Ask
      {...same}
      key="fresh"
      title={title}
      sub={sub}
      note={rules.note(fresh)}
      value={fresh}
      onChange={v => setFresh(clean(v))}
      onGo={(v, seen) => {
        const bad = rules.problem(v);
        if (bad) return bad;
        if (seen) return onSave(v);
        setTwice(true);
      }}
    />
  );
}
