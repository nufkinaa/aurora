// The door's rules (src/authFlow.ts).
import {
  WORDS,
  adminWord,
  googleNext,
  newPasswordProblem,
  noAnswer,
  normalizeCode,
  refusalWords,
  resetBack,
  resetStatusNext,
  resetWays,
  sentence,
} from '../../src/authFlow';
import {passwordStrength, tooManyWords} from '../../src/passRules';

test('a wrong sign-in reads the same whatever was wrong (no account is given away)', () => {
  for (const status of [400, 401, 403]) {
    expect(refusalWords({status, message: 'wrong username or password'}, 'signin')).toEqual({
      field: 'password',
      words: "Those two don't match. Try again.",
    });
  }
});

test('the right password of somebody the admin locked: the server says so, not that the two do not match', () => {
  expect(refusalWords({status: 401, message: 'that profile is locked — talk to Elia'}, 'signin')).toEqual({
    field: null,
    words: 'That profile is locked — talk to Elia.',
  });
});

test('too many tries carries the wait; no answer is the connection words', () => {
  expect(refusalWords({status: 429, message: 'slow down', retryAfter: 600}, 'signin').words).toBe(
    'Too many tries. Wait 10 minutes, then try again.',
  );
  expect(refusalWords({status: 429}, 'resetCode').words).toBe(tooManyWords(undefined));
  expect(refusalWords({status: 0, message: 'Network request failed'}, 'resetRequest')).toEqual({
    field: null,
    words: "Can't reach Aurora. Check your connection and try again.",
  });
  expect(refusalWords(null, 'signin').words).toBe(WORDS.offline);
});

test('a refusal with a field lands next to that field, as a sentence', () => {
  expect(refusalWords({status: 400, message: 'nobody is called that', field: 'username'}, 'resetRequest')).toEqual({
    field: 'identifier',
    words: 'Nobody is called that.',
  });
  expect(refusalWords({status: 400, message: 'x', field: 'newPassword', code: 'short'}, 'newPassword')).toEqual({
    field: 'newPassword',
    words: 'Use at least 4 characters.',
  });
  expect(refusalWords({status: 400, message: 'x', code: 'mismatch'}, 'resetComplete')).toEqual({
    field: 'confirm',
    words: WORDS.mismatch,
  });
  expect(refusalWords({status: 400, message: 'x', code: 'same'}, 'newPassword')).toEqual({
    field: 'newPassword',
    words: WORDS.same,
  });
  // a status line (no words from the server) is never shown
  expect(refusalWords({status: 500, message: '500 /api/auth/login'}, 'signin').words).toBe("That didn't work. Try again.");
});

test('reset code refusals: wrong, expired, used - each says what to do next', () => {
  expect(refusalWords({status: 400, code: 'wrong', message: 'no'}, 'resetCode', 'Elia')).toEqual({
    field: 'code',
    words: "That's not the code. Check it, or ask Elia for a new one.",
  });
  expect(refusalWords({status: 410, code: 'expired', message: 'gone'}, 'resetCode', 'Elia')).toEqual({
    field: 'code',
    words: 'That code has ended. Ask Elia for a new one.',
  });
  expect(refusalWords({status: 410, code: 'used', message: 'gone'}, 'resetCode', 'Elia').words).toBe(
    'That code was used already. Ask Elia for a new one.',
  );
  expect(refusalWords({status: 410, code: 'expired'}, 'resetComplete').field).toBeNull();
  expect(refusalWords({status: 410}, 'resetComplete').words).toBe(WORDS.spent);
});

test('new password: the rule, then not the old one, then the second time', () => {
  expect(newPasswordProblem('abc', 'abc')).toBe('Use at least 4 characters.');
  expect(newPasswordProblem('abcd', 'abcd', 'abcd')).toBe(WORDS.same);
  expect(newPasswordProblem('abcd', 'abc')).toBe(WORDS.mismatch);
  expect(newPasswordProblem('abcd', '')).toBe(WORDS.mismatch);
  expect(newPasswordProblem('abcd', 'abcd', 'old')).toBeNull();
  // typed in plain sight: once is enough
  expect(newPasswordProblem('abcd')).toBeNull();
});

test('reset codes are compared without spaces, dashes or case', () => {
  expect(normalizeCode(' ab12-cd34 ')).toBe('AB12CD34');
  expect(normalizeCode('--')).toBe('');
});

test('the ways to reset: admin and code always; Google and email when offered', () => {
  expect(resetWays({google: false, email: false, admin: true})).toEqual(['admin', 'code']);
  expect(resetWays({google: true, email: true, admin: true})).toEqual(['email', 'google', 'admin', 'code']);
  expect(resetWays(null)).toEqual(['admin', 'code']);
});

test('Back goes one step back, and out of the reset from its first page', () => {
  expect(resetBack('who', true)).toBeNull();
  expect(resetBack('choose', true)).toBe('who');
  expect(resetBack('choose', false)).toBeNull();
  for (const step of ['google', 'adminWait', 'code', 'email', 'emailSent', 'newPassword'] as const) expect(resetBack(step, false)).toBe('choose');
  expect(resetBack('code', false, 'adminWait')).toBe('adminWait');
});

test('waiting for the admin: keep waiting, carry on with the token, or stop with words', () => {
  expect(resetStatusNext({status: 'pending'})).toEqual({next: 'wait'});
  expect(resetStatusNext(null)).toEqual({next: 'wait'});
  // approved without a token is not something to act on
  expect(resetStatusNext({status: 'approved'})).toEqual({next: 'wait'});
  expect(resetStatusNext({status: 'approved', token: 't1'})).toEqual({next: 'approved', token: 't1'});
  const d = resetStatusNext({status: 'declined'});
  expect(d.next).toBe('stop');
  if (d.next === 'stop') expect(d.words('Elia')).toBe('Elia said no to this one. Ask in person.');
  const x = resetStatusNext({status: 'expired'});
  if (x.next === 'stop') expect(x.words('Elia')).toBe('This has ended. Ask again if you still need it.');
});

test("Google's answer, by why it was asked", () => {
  expect(googleNext({pending: true}, 'signin')).toEqual({next: 'wait'});
  expect(googleNext({profile: {id: 'a'}, profileToken: 't', session: 's'}, 'signin')).toEqual({next: 'signedIn'});
  expect(googleNext({signup: {email: 'g@x.io'}}, 'signin')).toEqual({
    next: 'stranger',
    email: 'g@x.io',
  });
  expect(googleNext({reset: {token: 'rt', name: 'Tess'}}, 'reset')).toEqual({next: 'reset', token: 'rt', name: 'Tess'});
  // a reset with no linked profile never turns into a sign-in
  expect(googleNext({signup: {email: 'g@x.io'}}, 'reset').next).toBe('error');
  expect(googleNext({}, 'signin')).toEqual({next: 'error', words: "Google didn't finish. Try again."});
});

test('words: the admin has a name or a plain one; server sentences are tidied', () => {
  expect(adminWord('')).toBe('the admin');
  expect(adminWord(' Elia ')).toBe('Elia');
  expect(sentence('that email is already in use')).toBe('That email is already in use.');
  expect(sentence('Done!')).toBe('Done!');
});

test('the strength hint is a hint: shown labels are the contract words', () => {
  expect(passwordStrength('ab').label).toBe('Too short');
  expect(passwordStrength('password').label).toBe('Weak');
  expect(['Okay', 'Good', 'Strong']).toContain(passwordStrength('Blue-Kettle-91').label);
});

test('a start keeps the sign-in while the server says nothing; only its own no ends it', () => {
  for (const status of [0, 408, 429, 502, 503, 504]) expect(noAnswer({status})).toBe(true);
  expect(noAnswer(new Error('Network request failed'))).toBe(true);
  for (const status of [401, 403, 404, 500]) expect(noAnswer({status})).toBe(false);
});
