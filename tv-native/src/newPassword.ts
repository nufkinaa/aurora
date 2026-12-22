// The rules of the page that wants a new password (screens/NewPassword.tsx). Two reasons to be there:
//   "forced": the admin asked for one. Saving it takes the current password, which this TV knows after a
//     typed sign-in or an unlock, and asks for otherwise (the phone's code, Google).
//   "setup": the profile signs in with Google only and has no password yet. Nothing to ask.
import {FieldName, refusalWords, RefusalLike, WORDS} from './authFlow';

export {MIN_PASSWORD} from './passRules';

type NewPasswordMode = {mode: 'loading' | 'setup' | 'forced'; askCurrent: boolean};

/** Which of the two. `typed`: the password this TV just saw (null when it
 *  saw none). `me`: /api/me's answer - undefined while it is on its way,
 *  null when it could not be had. */
export function newPasswordMode(
  typed: string | null,
  me: {passwordSetup?: boolean} | null | undefined,
): NewPasswordMode {
  if (typeof typed === 'string') return {mode: 'forced', askCurrent: false};
  if (me === undefined) return {mode: 'loading', askCurrent: false};
  if (me && me.passwordSetup) return {mode: 'setup', askCurrent: false};
  return {mode: 'forced', askCurrent: true};
}

/** What to say when the server refused the save (POST /api/profiles/:id/
 *  password or /api/auth/password), and next to which field: 401 = the
 *  current password is wrong; 400 carries a `code` ("same", "short",
 *  "mismatch") and words written for the viewer; 429 carries the wait. */
export function saveRefusal(e: RefusalLike | null | undefined, admin = 'the admin'): {field: FieldName | null; words: string} {
  if (e && e.status === 401) return {field: 'current', words: WORDS.badPassword};
  return refusalWords(e, 'newPassword', admin);
}
