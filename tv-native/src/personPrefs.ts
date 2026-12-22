// The settings that follow a person: which keys, their values, and what wins when the TV and the profile
// say different things. Pure; personSync.ts reads, writes and remembers.
//
// These live on the profile (the server's `prefs`), so they are the same on the website, the phone and
// every TV. Everything else in storage.ts Prefs is this box's own (its notices, the last subtitle picked).
// A key the profile does not carry means the default.

import {styleFromDevice, SubStyle, SUB_STYLE_DEFAULTS, SUB_STYLE_KEYS, SubStyleKey, validStyle} from './subStyle';

export type SubLang = 'any' | 'he' | 'en' | 'ru';
// the language after it, for a title that has nothing in it
export type SubLang2 = 'none' | 'he' | 'en' | 'ru';
export type VoiceLangPref = 'auto' | 'he' | 'en';
export type MatchFrameRate = 'auto' | 'off';
export type Surround = 'auto' | 'stereo';
const MATCH_FRAME_RATES: MatchFrameRate[] = ['auto', 'off'];
const SURROUNDS: Surround[] = ['auto', 'stereo'];
const SUB_LANGS2: SubLang2[] = ['none', 'he', 'en', 'ru'];
export type PersonPrefs = {
  autoplayNext: boolean;
  // skip intros and recaps by itself
  skipIntros: boolean;
  // a suggestion shows its trailer on Home, without sound
  homeTrailers: boolean;
  subsDefault: boolean;
  subLang: SubLang;
  subLang2: SubLang2;
  voiceLang: VoiceLangPref;
  usageStats: boolean;
  smartDownloads: boolean;
  smartCleanup: boolean;
  readyNotice: boolean;
  // "Pick a few you loved" has been offered once
  tasteAsked: boolean;
  nightMode: boolean;
  dialogueBoost: boolean;
  // the shows whose intro is skipped by itself (their ids, the newest first)
  skipShows: string[];
  matchFrameRate: MatchFrameRate;
  surround: Surround;
} & SubStyle;
export type PersonKey = keyof PersonPrefs;

export const PERSON_DEFAULTS: PersonPrefs = {
  autoplayNext: true,
  skipIntros: false,
  homeTrailers: true,
  subsDefault: true,
  subLang: 'any',
  subLang2: 'none',
  voiceLang: 'auto',
  usageStats: true,
  smartDownloads: true,
  smartCleanup: true,
  readyNotice: true,
  tasteAsked: false,
  nightMode: false,
  dialogueBoost: false,
  skipShows: [],
  ...SUB_STYLE_DEFAULTS,
  matchFrameRate: 'auto',
  surround: 'auto',
};
export const PERSON_KEYS = Object.keys(PERSON_DEFAULTS) as PersonKey[];
// (cueSize / cueBackground: kept on the box only as what the one-time move reads)
export const SUB_LANGS: SubLang[] = ['any', 'he', 'en', 'ru'];
const VOICE_LANGS: VoiceLangPref[] = ['auto', 'he', 'en'];

// the keys whose value is one of a closed set of words; the subtitle look's
// keys are checked by subStyle.ts; every other key is on/off
const CLOSED: Partial<Record<PersonKey, readonly string[]>> = {
  subLang: SUB_LANGS,
  subLang2: SUB_LANGS2,
  voiceLang: VOICE_LANGS,
  matchFrameRate: MATCH_FRAME_RATES,
  surround: SURROUNDS,
};
const valid = (key: PersonKey, value: unknown): boolean => {
  const set = CLOSED[key];
  if (set) return set.includes(value as string);
  if (key === 'skipShows') return Array.isArray(value) && value.every(x => typeof x === 'string');
  if ((SUB_STYLE_KEYS as string[]).includes(key)) return validStyle(key as SubStyleKey, value);
  return typeof value === 'boolean';
};

/** The person-level keys out of anything (the server's `prefs`, a stored
 *  blob), keeping only values of the right kind. */
export const readPerson = (from: unknown): Partial<PersonPrefs> => {
  const out: Partial<PersonPrefs> = {};
  if (!from || typeof from !== 'object') return out;
  const src = from as Record<string, unknown>;
  for (const k of PERSON_KEYS) {
    if (Object.prototype.hasOwnProperty.call(src, k) && valid(k, src[k])) (out as Record<string, unknown>)[k] = src[k];
  }
  return out;
};

// (a list is the same when it says the same)
export const sameValue = (a: unknown, b: unknown) => a === b || (Array.isArray(a) && JSON.stringify(a) === JSON.stringify(b));

// What this box remembers of one person: the values it knows, and which of
// them were changed HERE and have not reached the server yet.
//   gen   which one-time moves this record has had (absent: only the first,
//         2026-10-10's; 2: the subtitle look's too, 2026-10-19; 3: and the
//         trailers of Home switched off on this box, 2026-12-23)
export type PersonRecord = {v: Partial<PersonPrefs>; dirty: PersonKey[]; gen?: number};
export const MOVE_GEN = 3;
export const emptyRecord = (): PersonRecord => ({v: {}, dirty: [], gen: MOVE_GEN});
export const readRecord = (raw: unknown): PersonRecord | null => {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as {v?: unknown; dirty?: unknown; gen?: unknown};
  const v = readPerson(r.v);
  const dirty = Array.isArray(r.dirty) ? PERSON_KEYS.filter(k => (r.dirty as unknown[]).includes(k) && k in v) : [];
  return {v, dirty, gen: typeof r.gen === 'number' ? r.gen : 1};
};

/** Home's trailers, when this box had them switched off (its own key, until 2026-12-23). */
const trailersOff = (box: unknown): Partial<PersonPrefs> => ((box as {heroTrailers?: unknown} | null)?.heroTrailers === false ? {homeTrailers: false} : {});

/** THE ONE-TIME MOVE. The first time a person is seen on a box that used to
 *  keep these choices for everyone, the box's value becomes that person's —
 *  only where it is a real choice (not the default), and, by `resolve` below,
 *  only if their profile says nothing about it. */
export const seedFromBox = (box: unknown): PersonRecord => {
  const had = readPerson(box);
  const v: Partial<PersonPrefs> = {};
  for (const k of PERSON_KEYS) {
    if (k in had && !sameValue(had[k], PERSON_DEFAULTS[k])) (v as Record<string, unknown>)[k] = had[k];
  }
  // the box's old subtitle look (cueSize / cueBackground), as the person's
  Object.assign(v, styleFromDevice(box, 'tv'), trailersOff(box));
  return {v, dirty: [], gen: MOVE_GEN};
};

/** THE LATER ONE-TIME MOVES, for a person this box already knew: the box's
 *  old subtitle look, and its trailers switched off, join what it remembers of them, where
 *  it has nothing of its own for that key — and, by resolvePerson, only if
 *  their profile says nothing either. */
export const upgradeRecord = (rec: PersonRecord, box: unknown): PersonRecord => {
  if ((rec.gen || 1) >= MOVE_GEN) return rec;
  const v = {...rec.v} as Record<string, unknown>;
  const later = {...((rec.gen || 1) < 2 ? styleFromDevice(box, 'tv') : {}), ...trailersOff(box)};
  for (const [k, val] of Object.entries(later)) if (!(k in v)) v[k] = val;
  return {v: v as Partial<PersonPrefs>, dirty: rec.dirty, gen: MOVE_GEN};
};

type Resolved = {
  /** what applies right now */
  effective: PersonPrefs;
  /** what to send to the profile (empty when there is nothing to send) */
  push: Partial<PersonPrefs>;
  /** what the box remembers afterwards */
  rec: PersonRecord;
};

/** What applies, given what the profile says (`server`: its person-level
 *  keys, or NULL when the server could not be asked) and what this box
 *  remembers. Per key, in this order:
 *    1. changed on this TV and not yet delivered  → that value, sent again
 *    2. the profile says                          → the profile's value
 *    3. the box remembers one (the one-time move, or a server too old to
 *       store the key)                            → it, and it is offered
 *                                                   to the profile when it is
 *                                                   not just the default
 *    4. nothing anywhere                          → the default
 *  With no server (offline) nothing is sent and the remembered values hold. */
export const resolvePerson = (server: Partial<PersonPrefs> | null, rec: PersonRecord): Resolved => {
  const effective = {...PERSON_DEFAULTS} as Record<string, unknown>;
  const push: Record<string, unknown> = {};
  const v = {...rec.v} as Record<string, unknown>;
  for (const k of PERSON_KEYS) {
    const mine = Object.prototype.hasOwnProperty.call(rec.v, k);
    if (mine && rec.dirty.includes(k)) {
      effective[k] = rec.v[k];
      if (server) push[k] = rec.v[k];
    } else if (server && Object.prototype.hasOwnProperty.call(server, k)) {
      effective[k] = server[k];
      v[k] = server[k];
    } else if (mine) {
      effective[k] = rec.v[k];
      if (server && !sameValue(rec.v[k], PERSON_DEFAULTS[k])) push[k] = rec.v[k];
    }
  }
  return {
    effective: effective as PersonPrefs,
    push: push as Partial<PersonPrefs>,
    rec: {v: v as Partial<PersonPrefs>, dirty: rec.dirty.filter(k => k in v), gen: rec.gen},
  };
};

/** A choice made on this TV: remembered at once, and owed to the profile. */
export const changePerson = <K extends PersonKey>(rec: PersonRecord, key: K, value: PersonPrefs[K]): PersonRecord => ({
  v: {...rec.v, [key]: value},
  dirty: rec.dirty.includes(key) ? rec.dirty : [...rec.dirty, key],
  gen: rec.gen,
});

/** The profile answered a write of `sent` with `answer` (its person-level
 *  keys now). What was sent is no longer owed — unless it changed again here
 *  while the write was on its way. A server too old to store a key answers
 *  without it: the box keeps its own value for that key (rule 3 above). */
export const afterPush = (rec: PersonRecord, sent: Partial<PersonPrefs>, answer: Partial<PersonPrefs>): PersonRecord => {
  const v = {...rec.v} as Record<string, unknown>;
  const settled: PersonKey[] = [];
  for (const k of PERSON_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(sent, k)) continue;
    if (!sameValue(rec.v[k], sent[k])) continue; // changed again meanwhile: still owed
    settled.push(k);
    if (Object.prototype.hasOwnProperty.call(answer, k)) v[k] = answer[k];
  }
  return {v: v as Partial<PersonPrefs>, dirty: rec.dirty.filter(k => !settled.includes(k)), gen: rec.gen};
};
