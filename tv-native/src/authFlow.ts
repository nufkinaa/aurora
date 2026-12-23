// The door's rules, without any drawing: what stops an answer, which words a refusal gets, where a step
// goes back to. screens/SignIn, Reset and NewPassword draw it. The words are the website's (door.js, login.js).
import {MIN_PASSWORD, passwordProblem, tooManyWords} from './passRules';

/** What an answer can be wrong about. Null in a refusal: about the whole step. */
export type FieldName = 'identifier' | 'password' | 'newPassword' | 'confirm' | 'current' | 'code';

export const cap = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);

export const WORDS = {
  offline: "Can't reach Aurora. Check your connection and try again.",
  noIdentifier: 'Type your username or email.',
  noPassword: 'Type your password.',
  // the same for a name that does not exist and a wrong password
  badSignin: "Those two don't match. Try again.",
  badPassword: "That's not it. Try again.",
  mismatch: "Those two aren't the same. Try again.",
  same: "That's the old password. Choose a different one.",
  noCode: 'Type the code.',
  failed: "That didn't work. Try again.",
  spent: 'This has ended. Start again from “Forgot your password?”',
} as const;

/** "{admin}": the server's admin name as it is written ("Elia", or its default "the admin"), for the
 *  middle of a sentence; cap() it to start one. */
export const adminWord = (name?: string | null): string => String(name || '').trim() || 'the admin';

/** A server sentence made to look like one: capital first letter, a full stop. */
export const sentence = (s: string): string => {
  const t = cap(String(s || '').trim());
  return !t || /[.!?…]$/.test(t) ? t : t + '.';
};

/** What stops a new password: the rule, the old one again, or the second time not being the first.
 *  `again` undefined: it was typed in plain sight, so once is enough. */
export function newPasswordProblem(fresh: string, again?: string, current?: string | null): string | null {
  const p = passwordProblem(fresh);
  if (p) return p;
  if (current && fresh === current) return WORDS.same;
  return again !== undefined && fresh !== again ? WORDS.mismatch : null;
}

/** A reset code as the person typed it, made what the server compares: capitals, no spaces or dashes. */
export const normalizeCode = (s: string): string =>
  String(s || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

/** What the server's refusal looks like to this module (api.ts ApiError). */
export type RefusalLike = {status?: number; message?: string; code?: string; field?: string; retryAfter?: number};
type Where = 'signin' | 'resetRequest' | 'resetCode' | 'resetComplete' | 'newPassword' | 'google';
type Refusal = {field: FieldName | null; words: string};

const FIELD_OF: Record<string, FieldName> = {
  identifier: 'identifier',
  username: 'identifier',
  password: 'password',
  newPassword: 'newPassword',
  confirm: 'confirm',
  code: 'code',
  currentPassword: 'current',
  current: 'current',
};

/** A refused request in plain words, and what it is about. Never says whether an account exists: the
 *  server does not either. */
export function refusalWords(e: RefusalLike | null | undefined, where: Where, admin = 'the admin'): Refusal {
  const status = e && typeof e.status === 'number' ? e.status : 0;
  if (status === 0) return {field: null, words: WORDS.offline};
  if (status === 429 || e?.code === 'limited') return {field: null, words: tooManyWords(e?.retryAfter)};
  const field: FieldName | null = e?.field ? FIELD_OF[e.field] || null : null;
  // (a profile the admin locked: the server says so once the password was right, and with the same status)
  const locked = /\blocked\b/.test(e?.message || '');
  if (where === 'signin' && !locked && (status === 401 || status === 400 || status === 403) && !e?.field) return {field: 'password', words: WORDS.badSignin};
  const code = e?.code;
  if (code === 'mismatch') return {field: field || 'confirm', words: WORDS.mismatch};
  if (code === 'short') return {field: field || 'newPassword', words: `Use at least ${MIN_PASSWORD} characters.`};
  if (where === 'resetCode') {
    if (code === 'expired') return {field: 'code', words: `That code has ended. Ask ${admin} for a new one.`};
    if (code === 'used') return {field: 'code', words: `That code was used already. Ask ${admin} for a new one.`};
    if (code === 'wrong' || status === 400 || status === 401 || status === 404) return {field: 'code', words: `That's not the code. Check it, or ask ${admin} for a new one.`};
  }
  if (where === 'resetComplete' && (code === 'expired' || code === 'used' || status === 410)) return {field: null, words: WORDS.spent};
  if (code === 'same') return {field: field || 'newPassword', words: WORDS.same};
  return {field, words: e?.message && !/^\d{3} /.test(e.message) ? sentence(e.message) : WORDS.failed};
}

/** The server's own sentence, for a refusal it writes for viewers. A refusal without one is not the server's (what
 *  stands in front of it answers while it starts again), and its status and address are nothing to read. */
export const serverWords = (e: unknown): string => {
  const {status, message = ''} = (e || {}) as RefusalLike;
  if (status && message && !/^\d{3} /.test(message)) return message;
  return noAnswer(e) ? WORDS.offline : WORDS.failed;
};

// ---- a forgotten password ----

type ResetOptionsLike = {google?: boolean; email?: boolean; admin?: boolean};
export type ResetWay = 'email' | 'google' | 'admin' | 'code';

/** The ways to a new password, in order. The admin and a code are always there; the others only when
 *  the server can do them. */
export const resetWays = (o: ResetOptionsLike | null | undefined): ResetWay[] => [
  ...(o?.email ? (['email'] as const) : []),
  ...(o?.google ? (['google'] as const) : []),
  'admin',
  'code',
];

export type ResetStep = 'who' | 'choose' | 'google' | 'adminWait' | 'code' | 'email' | 'emailSent' | 'newPassword';

/** Where Back goes from a reset step. null = out of it. `asked`: the name was asked for here. `came`: the
 *  step the code was asked from. */
export function resetBack(step: ResetStep, asked: boolean, came?: ResetStep | null): ResetStep | null {
  if (step === 'who') return null;
  if (step === 'choose') return asked ? 'who' : null;
  if (step === 'code' && came === 'adminWait') return 'adminWait';
  return 'choose';
}

/** What a poll of a request to the admin means for the page that waits. */
export function resetStatusNext(s: {status?: string; token?: string} | null | undefined):
  | {next: 'wait'}
  | {next: 'approved'; token: string}
  | {next: 'stop'; words: (admin: string) => string} {
  const st = s?.status;
  if (st === 'approved' && s?.token) return {next: 'approved', token: s.token};
  if (st === 'declined') return {next: 'stop', words: admin => `${cap(admin)} said no to this one. Ask in person.`};
  if (st === 'expired' || st === 'used') return {next: 'stop', words: () => 'This has ended. Ask again if you still need it.'};
  return {next: 'wait'};
}

export const RESET_POLL_MS = 4000;

// ---- Google ----

/** What Google's answer means, by why it was asked. */
export type GoogleNext =
  | {next: 'wait'}
  | {next: 'signedIn'}
  | {next: 'stranger'; email: string}
  | {next: 'reset'; token: string; name: string}
  | {next: 'error'; words: string};
export function googleNext(
  p: {pending?: boolean; signup?: {email?: string | null}; reset?: {token: string; name: string}; profile?: {id?: string}; profileToken?: string; session?: string; error?: string} | null | undefined,
  intent: 'signin' | 'reset',
): GoogleNext {
  if (!p || p.pending) return {next: 'wait'};
  if (p.reset && p.reset.token) return {next: 'reset', token: p.reset.token, name: p.reset.name || ''};
  if (intent === 'reset') return {next: 'error', words: "Nobody here uses that Google account. Try another way."};
  if (p.signup) return {next: 'stranger', email: String(p.signup.email || '')};
  if (p.profile?.id && p.profileToken && p.session) return {next: 'signedIn'};
  return {next: 'error', words: p.error ? sentence(p.error) : "Google didn't finish. Try again."};
}

/** Nobody answered, or only that it is not the moment: it says nothing about who is signed in. */
export const noAnswer = (e: unknown): boolean => {
  const status = Number((e as {status?: number} | null)?.status) || 0;
  return status === 0 || [408, 429, 502, 503, 504].includes(status);
};
