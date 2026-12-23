// THE PROFILE WALL'S RULES, shared by the TV's wall (screens/ProfileGate.tsx)
// and the phone's (phone/screens/Gate.tsx): which profiles, in which order,
// what a press on a tile does (straight in, the password, the household PIN,
// leaving a kids profile), and what each answer from the server means. Moved
// out of ProfileGate.tsx as it was; the comments
// below are the TV's and hold for both.
//
// KIDS PROFILES (2026-10-08). A kids profile wears a "Kids" badge. Entering
// one writes a lock on this TV (storage.ts KidsLock); while that lock stands,
// opening any OTHER profile first asks for the household PIN, which the
// server checks (POST /api/kids/exit). Going back into the same kids profile
// — or into a stricter one — asks nothing. Separately, the server itself asks
// for the PIN before it opens a grown-up's profile that has no password
// (401 {pinRequired:true} from unlock); the same PIN view answers that.
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AppState} from 'react-native';
import {api, getSession, setSession, ApiError, Profile} from './api';
import {noAnswer, serverWords, WORDS} from './authFlow';
import {paintable, primeNext} from './homeSnapshot';
import {
  clearKidsLock,
  KidsLock,
  loadKidsLock,
  loadRecentProfiles,
  pushRecentProfile,
  saveAuthSession,
  saveKidsLock,
} from './storage';
import {byName} from './listOrder';
import {profilePicked} from './telemetry'; // [analytics]

export type OnChosen = (profileId: string, token: string | null, sid?: string | null, extra?: {mustReset?: boolean; typed?: string | null}) => void;
/** What a press on a tile came to ([play-on-tv]: the TV tells the phone that
 *  sent a title): in, the password is asked for, the PIN is, the admin locked
 *  them, or it went wrong. */
type Door = 'in' | 'password' | 'pin' | 'locked' | 'error';

// no answer about the faces: asked again after this
const AGAIN_MS = 3000;

/** Home's last answer for them, kept on this device, is read while the server opens the door, and their Home starts
 *  with it. Without one it is asked for as they come in, while its page is made. */
const homeAhead = (p: Profile) => {
  const comeIn = primeNext(p.id, p.kids);
  // (the door can be open before the copy has been read)
  return () =>
    void comeIn().then(got => {
      if (!paintable(p.id, got)) api.home(p.id).catch(() => {});
    });
};

// Does picking `p` mean LEAVING the kids profile this TV is locked to?
// Not when it is that profile, nor a kids profile at least as strict.
const leavesKids = (p: Profile, lock: KidsLock | null) =>
  !!lock && p.id !== lock.id && !(p.kids && p.kids.maxAge <= lock.maxAge);

export function useProfileWall(onChosen: OnChosen) {
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [loadError, setLoadError] = useState('');
  const [pwFor, setPwFor] = useState<Profile | null>(null);
  const [password, setPassword] = useState('');
  const [pwError, setPwError] = useState('');
  const [busy, setBusy] = useState(false);
  // Bumped by the failure state's Retry.
  const [attempt, setAttempt] = useState(0);
  // The kids profile this TV is in (or was last left in): see the header.
  const [lock, setLock] = useState<KidsLock | null>(null);
  // The PIN view: who it is for, and why. 'exit' = leaving the kids profile
  // (checked by /api/kids/exit); 'open' = the server asked for the PIN to
  // open a profile that has no password (checked by unlock itself).
  const [pinFor, setPinFor] = useState<{profile: Profile; mode: 'exit' | 'open'} | null>(null);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  // The PIN the server last accepted in this visit to the wall — so leaving a
  // kids profile for a password-free one asks once, not twice.
  const goodPin = useRef('');

  // Whose sign-in this device holds, asked together with the faces: a press need not wait to hear it.
  const mine = useRef<{sid: string | null; who: ReturnType<typeof api.me>} | null>(null);
  const whose = () => {
    const sid = getSession();
    if (mine.current?.sid !== sid) {
      const who = api.me();
      mine.current = {sid, who};
      who.catch(() => (mine.current = null)); // (no answer: the press asks again)
    }
    return mine.current!.who;
  };

  // This page can stand for days (a TV sleeps on it): back in front, the faces are read again.
  const known = useRef(false);
  useEffect(() => {
    const front = AppState.addEventListener('change', s => s === 'active' && setAttempt(n => n + 1));
    return () => front.remove();
  }, []);
  // The faces, this TV's own order of them, and its kids lock, as they are now.
  const here = useRef(true);
  const read = useCallback(async () => {
    const [list, rec, kl] = await Promise.all([api.profiles(), loadRecentProfiles(), loadKidsLock()]);
    // A lock only means something while its profile is still a kids one
    // (the admin switched kids mode off, or deleted it: nothing to guard).
    const still = kl ? list.find(p => p.id === kl.id) : null;
    const now = kl && still && still.kids ? {id: kl.id, maxAge: still.kids.maxAge} : null;
    if (here.current) {
      known.current = true;
      setProfiles(list);
      setRecent(rec);
      setLoadError(was => (was === WORDS.offline ? '' : was)); // (read again for a person who changed: that is still said)
      if (now) console.log('[kids] wall: this TV is locked to kids profile', now.id, 'limit', now.maxAge);
      else if (kl) {
        console.log('[kids] wall: stored lock', kl.id, 'is void (no longer a kids profile)');
        clearKidsLock();
      }
      setLock(now);
    }
    return {list, lock: now};
  }, []);
  useEffect(() => {
    let live = true;
    let later: ReturnType<typeof setTimeout> | undefined;
    here.current = true;
    if (getSession()) whose().catch(() => {});
    // Deliberately NOT clearing loadError here: doing so unmounts the Retry
    // button for the whole in-flight window, and with nothing else focusable
    // during a retry that is a dead remote on the one screen with no way back.
    // The error (and its button) clear on success instead.
    read().catch(e => {
      if (!live) return;
      if (!known.current) setLoadError(WORDS.offline);
      // (a TV is awake before its network is; asleep, it asks when it wakes)
      if (noAnswer(e) && AppState.currentState !== 'background') later = setTimeout(() => setAttempt(n => n + 1), AGAIN_MS);
    });
    return () => {
      live = here.current = false;
      clearTimeout(later);
    };
  }, [attempt, read]);

  // This TV's own profiles first (most recent first), everything else by name.
  const ordered = useMemo(() => {
    const list = profiles || [];
    const rank = new Map(recent.map((id, i) => [id, i]));
    return [...list].sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id)! : Infinity;
      const rb = rank.has(b.id) ? rank.get(b.id)! : Infinity;
      if (ra !== rb) return ra - rb;
      return byName(a.name, b.name);
    });
  }, [profiles, recent]);

  const askPassword = (p: Profile): Door => {
    setPinFor(null);
    setPwFor(p);
    setPassword('');
    setPwError('');
    return 'password';
  };

  const choose = async (p: Profile, pw = '', withPin = goodPin.current): Promise<Door> => {
    // A second OK while the unlock is in flight would double-POST and call
    // onChosen twice.
    if (busy) return 'error';
    setBusy(true);
    setPwError('');
    setPinError('');
    const home = homeAhead(p);
    try {
      const res = await api.unlock(p.id, pw, withPin || undefined);
      if (res.token) {
        if (!res.mustReset) profilePicked(); // [analytics] profile accepted → Home usable, as a timing (a new password to choose comes before Home)
        // Remember it for this TV before handing control up, so the next visit
        // to the gate lands straight on the profile actually used here.
        // (written down on the way: nobody waits for that)
        pushRecentProfile(p.id);
        // Into a kids profile: this TV is locked to it from here on. Into
        // anyone else's: whatever lock there was has been answered for.
        // (That lock is waited for: Home's kept copy is judged by it.)
        if (p.kids) {
          console.log('[kids] entered kids profile', p.id, 'limit', p.kids.maxAge, '- TV locked to it');
          await saveKidsLock({id: p.id, maxAge: p.kids.maxAge});
        } else {
          if (lock) console.log('[kids] left kids profile', lock.id, 'for', p.id, '- lock cleared');
          clearKidsLock();
        }
        // A claimed profile's unlock signs the device in on the spot — carry
        // the session up so the eventual flip to closed mode costs nothing.
        onChosen(p.id, res.token, res.session || null, res.mustReset ? {mustReset: true, typed: pw} : undefined);
        if (!res.mustReset) home();
        return 'in';
      } else {
        setPwError(res.error === 'wrong password' ? "That's not it. Try again." : "That didn't work. Try again.");
      }
    } catch (e) {
      // The household PIN is wanted (a profile with no password, in a house
      // with a kids profile) — or the one just sent was wrong / rate-limited.
      // The message is the server's own either way.
      if (e instanceof ApiError && (e.pinRequired || (e.status === 429 && pinFor))) {
        console.log('[kids] unlock of', p.id, 'wants the household PIN:', e.status, e.message);
        goodPin.current = '';
        setPwFor(null);
        setPin('');
        // (none was typed for this question: it is asked, and nothing is wrong yet. What let them out of a kids
        // profile was sent along, and may be the child's own passcode)
        setPinError(pinFor?.mode === 'open' || e.status === 429 ? e.message : '');
        setPinFor({profile: p, mode: 'open'});
        return 'pin';
      }
      // The server returns 401 for a wrong password and 403 for an admin-locked
      // profile — distinguish those from an actual network failure.
      // (A profile with no password has no password view to print into: its
      // failures used to vanish. They go to the wall's own error line.)
      else {
        const show = pw || pwFor ? setPwError : setLoadError;
        // They have a password since these faces were read, are locked, or have gone. The faces are read again,
        // and a password that was never asked for is no wrong one.
        const status = e instanceof ApiError ? e.status : 0;
        if (status === 403 || status === 404 || (status === 401 && !pw)) setAttempt(n => n + 1);
        if (status === 401 && !pw && !(e as ApiError).signinRequired) return askPassword(p);
        if (status === 404) show(`${p.name} isn't here any more.`);
        else if (e instanceof ApiError && e.status === 429) show(e.message);
        else if (e instanceof ApiError && e.status === 401) show("That's not it. Try again.");
        else if (e instanceof ApiError && e.status === 403) {
          // (or this phone is a child's: the server says which)
          show(e.message === 'locked by admin' ? `${p.name} is locked. Ask the admin.` : e.message);
        } else show(WORDS.offline);
      }
    } finally {
      setBusy(false);
    }
    return 'error';
  };

  // The PIN has let this TV out of the kids profile. If the TV is also SIGNED
  // IN as that profile (its unlock minted a session, which rides every
  // request as X-Session), the server would go on reading every request as
  // the child's — the grown-up's profile, opened next, would come up
  // filtered. The site is told by a cookie; here the session is simply ended.
  const dropKidsSession = async (kidId: string) => {
    if (!getSession()) return;
    try {
      const who = await whose();
      if (who.user && who.user.profileId === kidId) {
        console.log('[kids] this TV was signed in as the kids profile - ending that session');
        await api.logout().catch(() => {});
        setSession(null);
        await saveAuthSession(null);
      }
    } catch {}
  };

  // Past the kids lock (or there was none): the profile's own door.
  //
  // YOUR OWN PROFILE, ON A TV THAT IS SIGNED IN AS YOU, asks for no password:
  // the session this TV holds was made by that very password (the website
  // does the same at its picker). The server decides — /api/me says whose
  // session it is and /api/auth/profile-token turns it into an unlock token;
  // anything short of that (no session, someone else's, a refusal) falls
  // through to the password, as before.
  const open = async (p: Profile): Promise<Door> => {
    if (p.hasPassword && getSession() && !busy) {
      setBusy(true);
      try {
        let who = await whose();
        if (who.passwordResetRequired) who = await api.me(); // (or has it been chosen since?)
        // This TV's session is that profile's and a new password is owed
        // (server: /api/me says so instead of naming the user): straight to
        // the new-password screen, which saves with the session it holds.
        if (who.passwordResetRequired && who.resetProfile?.id === p.id) {
          onChosen(p.id, null, null, {mustReset: true, typed: null});
          return 'in';
        }
        if (who.user && who.user.profileId === p.id) {
          const home = homeAhead(p);
          const t = await api.profileTokenFromSession();
          if (t.token && t.profileId === p.id) {
            pushRecentProfile(p.id);
            if (p.kids) await saveKidsLock({id: p.id, maxAge: p.kids.maxAge});
            else clearKidsLock();
            onChosen(p.id, t.token, null, who.user.mustReset || who.mustReset ? {mustReset: true, typed: null} : undefined);
            if (!who.user.mustReset && !who.mustReset) home();
            return 'in';
          }
        }
      } catch (e) {
        // (it became due since the faces were read)
        if (e instanceof ApiError && e.passwordResetRequired) {
          onChosen(p.id, null, null, {mustReset: true, typed: null});
          return 'in';
        }
        // (nobody answers: a password would not be heard either, and they are signed in here)
        if (noAnswer(e)) {
          setLoadError(WORDS.offline);
          return 'error';
        }
        // the password it is
      } finally {
        setBusy(false);
      }
    }
    return p.hasPassword ? askPassword(p) : choose(p);
  };

  const onTile = async (pressed: Profile): Promise<Door> => {
    setLoadError('');
    if (!pressed.locked && !leavesKids(pressed, lock)) return open(pressed);
    if (busy) return 'error';
    // What stands in the way may have gone while this page stood there: the admin unlocked them, or the account left
    // children mode on another device. So the faces are read again, together with the question about the lock:
    // leaving a kids profile, does it have a passcode, or the house a PIN? (Which profile: nobody is in one here,
    // so the request does not say it by itself, and a passcode of its own went unasked.)
    setBusy(true);
    const [now, pinSet] = await Promise.all([
      read().catch(() => null),
      !lock ||
        api.kidsStatus(lock.id).then(
          r => !!r.pinSet,
          () => true, // can't tell (server unreachable): ask, never fail open
        ),
    ]);
    setBusy(false);
    const p = now?.list.find(x => x.id === pressed.id) || pressed;
    const child = now ? now.lock : lock;
    if (p.locked) {
      setLoadError(`${p.name} is locked. Ask the admin.`);
      return 'locked';
    }
    if (!child || !leavesKids(p, child)) return open(p);
    if (!pinSet) {
      // Nothing to ask for. The server says whether it lets go all the same: not of an account in children mode, which
      // only the admin can end then.
      try {
        await api.kidsExit('', child.id);
      } catch (e) {
        setLoadError(serverWords(e));
        return 'error';
      }
      console.log('[kids] leaving', child.id, '- no PIN is set, nothing to ask');
      await dropKidsSession(child.id);
      await clearKidsLock();
      setLock(null);
      return open(p);
    }
    console.log('[kids] leaving', child.id, 'for', p.id, '- asking for the household PIN');
    setPin('');
    setPinError('');
    setPinFor({profile: p, mode: 'exit'});
    return 'pin';
  };

  // OK on the PIN view.
  const submitPin = async () => {
    if (!pinFor || busy) return;
    const typed = pin.trim();
    if (!/^\d{4,6}$/.test(typed)) {
      setPinError('The passcode is 4 to 6 digits.');
      return;
    }
    const target = pinFor.profile;
    if (pinFor.mode === 'open') {
      // the unlock itself checks it (and comes back here if it was wrong)
      return choose(target, '', typed);
    }
    setBusy(true);
    setPinError('');
    try {
      await api.kidsExit(typed, lock ? lock.id : '');
      console.log('[kids] PIN accepted - lock on', lock?.id, 'lifted');
      goodPin.current = typed;
      if (lock) await dropKidsSession(lock.id);
      await clearKidsLock();
      setLock(null);
      setPinFor(null);
      setPin('');
      setBusy(false);
      // `choose` reads goodPin, so a password-free profile opens on this PIN
      if (target.hasPassword) open(target);
      else choose(target, '', typed);
      return;
    } catch (e) {
      // 401 "That's not the PIN." / 429 "too many attempts — try again in a
      // few minutes": the server's words, as they are.
      const msg = serverWords(e);
      console.log('[kids] PIN refused:', e instanceof ApiError ? e.status : 0, msg);
      setPinError(msg);
      setPin('');
    }
    setBusy(false);
  };
  return {
    profiles,
    ordered,
    recent,
    loadError,
    setLoadError,
    pwFor,
    setPwFor,
    password,
    setPassword,
    pwError,
    setPwError,
    busy,
    lock,
    pinFor,
    setPinFor,
    pin,
    setPin,
    pinError,
    setPinError,
    choose,
    open,
    onTile,
    submitPin,
    read,
    retry: () => setAttempt(n => n + 1),
  };
}
