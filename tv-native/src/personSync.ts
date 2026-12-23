// Settings that follow the person, kept in step with their profile.
// personPrefs.ts has the rules (which keys, what wins); this file does the
// reading, the writing and the remembering:
//
//   enterPerson(id)   a profile became active. What the box remembers of them
//                     applies at once (storage only), then the profile is
//                     asked and its values win. The first time a person is
//                     seen on this box, the box's old per-TV choices are
//                     offered to their profile (the one-time move).
//   setPersonPrefs    changes made here: applied and remembered at once,
//                     then written to the profile. If that fails they stay
//                     owed and go with the next write or refresh.
//   refreshPerson()   ask the profile again — the app came back to the front,
//                     or Settings was opened.
//   personChanged()   the server said it changed (`profile_updated`): an
//                     answer already on its way may be from before that.
//   leavePerson()     the profile was left.
//
// Offline, or against a server too old to store a key, the remembered value
// keeps applying: nothing here can make a setting stop working.
import {api, Profile} from './api';
import {
  afterPush,
  changePerson,
  MOVE_GEN,
  upgradeRecord,
  PersonKey,
  PersonPrefs,
  PersonRecord,
  readPerson,
  resolvePerson,
  sameValue,
  seedFromBox,
} from './personPrefs';
import {forgetMemo} from './api';
import {registerProfileCache} from './profileScope';
import {loadBoxPrefs, loadPersonRecord, savePersonRecord, savePrefs, setPersonOverlay} from './storage';

// `line`: one thing at a time with the server. Of two at once the older answer can come last, and would put
// an older choice back. `queued`: a write is waiting for its turn, and takes along what changes until then.
type Person = {id: string; rec: PersonRecord; effective: PersonPrefs; line: Promise<void>; queued: boolean};
let active: Person | null = null;
// what was already offered to a profile this run (a server too old to store a
// key would otherwise be sent it again on every refresh)
const offered = new Set<string>();
const subs = new Set<(p: PersonPrefs) => void>();
// the profile record as the server last gave it (its settings alone after a change made here), for whoever
// keeps a copy (navSection's cache) — set by SessionWiring, so this file needs no screen code
let onProfileRead: ((id: string, said: Partial<Profile>) => void) | null = null;
export const setProfileReadSink = (fn: typeof onProfileRead) => {
  onProfileRead = fn;
};

/** Called with the person's settings whenever they change (from here or from
 *  another device). */
export const onPersonPrefs = (fn: (p: PersonPrefs) => void) => {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
};
/** The active person's settings as known right now (null: nobody is in, or
 *  the box has not been read yet). */
export const personNow = (): PersonPrefs | null => (active ? active.effective : null);

const same = (a: PersonPrefs, b: PersonPrefs) => (Object.keys(a) as PersonKey[]).every(k => sameValue(a[k], b[k]));
// Whether there are subtitles, and in which language: said in Settings, on whatever device, it is newer than the
// last ones picked by hand in the player, which would go before it (subTracks.ts autoPick). They are forgotten
// with it: here in `apply`, on the profile in `push`.
const ABOUT_SUBS: PersonKey[] = ['subsDefault', 'subLang'];
const apply = (who: Person, rec: PersonRecord, effective: PersonPrefs) => {
  const changed = !same(who.effective, effective);
  if (ABOUT_SUBS.some(k => effective[k] !== who.effective[k])) savePrefs({lastSubSet: false});
  // (how a file plays here was answered for the old one: a sound sent out as it is would come up silent, and
  // the player would take that for something this TV cannot do, for a month)
  if (effective.surround !== who.effective.surround) forgetMemo('/api/item/');
  if (JSON.stringify(rec) !== JSON.stringify(who.rec)) savePersonRecord(who.id, rec);
  who.rec = rec;
  who.effective = effective;
  setPersonOverlay(effective);
  if (changed) for (const fn of subs) fn(effective);
};
const inTurn = (who: Person, job: () => Promise<void>) => {
  const run = () => (active === who ? job() : undefined);
  return (who.line = who.line.then(run, run));
};

const push = async (who: Person, values: Partial<PersonPrefs>) => {
  if (!Object.keys(values).length) return;
  const {id} = who;
  const prefs = ABOUT_SUBS.some(k => k in values && who.rec.dirty.includes(k)) ? {...values, subPick: null} : values;
  try {
    const answer = await api.updateProfile(id, {prefs: prefs as Record<string, string | boolean | null>});
    // (left meanwhile: no longer owed all the same, or this box would send it again one day, over a newer choice)
    if (active?.id !== id) savePersonRecord(id, afterPush(who.rec, values, readPerson(answer?.prefs)));
    const said = (answer && (answer.prefs as Record<string, unknown>)) || {};
    onProfileRead?.(id, {prefs: said as Profile['prefs']});
    if (!active || active.id !== id) return;
    // (left, and back already: what they chose since is newer than this)
    if (active !== who) return;
    // (what the answer says of the other settings is remembered too, not only shown)
    const r = resolvePerson(readPerson(said), afterPush(who.rec, values, readPerson(said)));
    apply(who, r.rec, r.effective);
  } catch {
    // still owed: the next refresh sends it again
  }
};

type ReadProfile = (id: string) => Promise<Profile | null | undefined>;
const askProfile: ReadProfile = async id => (await api.profiles()).find(p => p.id === id);
let asking: Promise<void> | null = null;
export const refreshPerson = (read = askProfile): Promise<void> => {
  if (!active) return Promise.resolve();
  if (asking) return asking;
  const who = active;
  const id = who.id;
  const mine = (asking = inTurn(who, async () => {
    let server: Partial<PersonPrefs> | null = null;
    try {
      const me = await read(id);
      if (me) {
        server = readPerson((me.prefs as Record<string, unknown>) || {});
        onProfileRead?.(id, me);
      }
    } catch {
      // not reachable: what the box remembers holds
    }
    if (active !== who) return;
    const r = resolvePerson(server, who.rec);
    apply(who, r.rec, r.effective);
    const owed: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r.push)) {
      // a choice made here is always sent; one merely remembered is offered once a run
      const tag = `${id}|${k}|${String(v)}`;
      if (!r.rec.dirty.includes(k as PersonKey) && offered.has(tag)) continue;
      offered.add(tag);
      owed[k] = v;
    }
    await push(who, owed as Partial<PersonPrefs>);
  }).finally(() => {
    if (asking === mine) asking = null;
  }));
  return mine;
};

/** `read`: where the profile's record is had from at the start (the rail reads the same one then). */
export const enterPerson = (id: string, read?: ReadProfile) => {
  if (active && active.id === id) return;
  active = null;
  asking = null;
  let stale = false;
  const ready = (async () => {
    const kept = await loadPersonRecord(id);
    let rec = kept;
    // never seen on this box: its old per-TV choices become this person's
    // (where their profile has none — resolvePerson, rule 3)
    if (!rec) rec = seedFromBox(await loadBoxPrefs());
    // [player-options] seen before 2026-10-19: the box's old subtitle look
    // joins them once (personPrefs.ts upgradeRecord)
    else if ((rec.gen || 1) < MOVE_GEN) rec = upgradeRecord(rec, await loadBoxPrefs());
    if (stale) return;
    const r = resolvePerson(null, rec);
    active = {id, rec: r.rec, effective: r.effective, line: Promise.resolve(), queued: false};
    setPersonOverlay(r.effective);
    if (rec !== kept) savePersonRecord(id, r.rec);
    for (const fn of subs) fn(r.effective);
  })();
  entering = () => {
    stale = true;
  };
  // nothing of the last person's shows through while the box is read
  setPersonOverlay(null, ready);
  ready
    .then(() => {
      if (!stale) refreshPerson(read);
    })
    .catch(() => {});
};
// withdraws an enterPerson whose storage read has not come back yet
let entering: (() => void) | null = null;

export const leavePerson = () => {
  entering?.();
  entering = null;
  active = null;
  asking = null;
  setPersonOverlay(null);
};

/** The server says it changed: an answer on its way may be from before that, so it is asked once more. */
export const personChanged = (): Promise<void> => (asking ? asking.then(() => refreshPerson()) : refreshPerson());

/** Choices made on this TV: one write for all of them, and for whatever else is still owed. */
export const setPersonPrefs = (values: Partial<PersonPrefs>) => {
  if (!active) return;
  const who = active;
  const rec = (Object.keys(values) as PersonKey[]).reduce((r, k) => changePerson(r, k, values[k]!), who.rec);
  apply(who, rec, resolvePerson(null, rec).effective);
  if (who.queued) return;
  who.queued = true;
  inTurn(who, () => {
    who.queued = false;
    return push(who, Object.fromEntries(who.rec.dirty.map(k => [k, who.rec.v[k]])));
  });
};
export const setPersonPref = <K extends PersonKey>(key: K, value: PersonPrefs[K]) => setPersonPrefs({[key]: value});

// Leaving a profile leaves its settings too (App.tsx → clearProfileCaches).
registerProfileCache('personSync', leavePerson);

/** Test-only. */
export const _personInternals = {
  reset: () => {
    leavePerson();
    offered.clear();
    subs.clear();
    onProfileRead = null;
  },
  record: (): PersonRecord | null => (active ? active.rec : null),
};
