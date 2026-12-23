// Aurora — boot, for the TV app (App.tsx) and the phone app (src/phone/PhoneApp.tsx).
// The stages and every rule below are the SAME for both; what each draws for
// a stage is handed in (`ui`, RootUi below), so the phone app never carries
// a TV screen and the TV app never a phone one. (Was App.tsx, moved as it was
// for the phone app.)
//
//   loading → find the server, restore the session
//   offline → neither address answered; it keeps looking by itself, and Retry looks at once
//   gate    → have a server, need a profile
//   home    → have both
//   reset   → signed in, and the admin asked for a new password first. THIS
//             ONE BLOCKS: the only ways off it are a new password or signing
//             out; Back does nothing, and it comes up again at the next
//             launch (storage.ts `aurora.mustReset`) and whenever the server
//             refuses a request with {passwordResetRequired:true}.
//   banned  → the admin banned this address; nothing reconnects by itself
//
// LOSING THE SIGN-IN WHILE THE APP IS OPEN — an admin's kick, "Sign out
// everywhere else" pressed on another device — is answered the way the
// website answers it (public/js/session.js): say why, then start over from
// boot, which already knows where a TV without a sign-in belongs (the sign-in
// screen when the server requires one, the profile wall otherwise — or
// straight back in, when nothing this TV holds was actually revoked).
//
// EVERY PROFILE CHANGE EMPTIES WHAT WAS HELD IN MEMORY FOR THE LAST PROFILE
// (profileScope.ts clearProfileCaches): leaving a profile, entering one,
// signing out, being signed out.
//
// CHILDREN MODE (2026-11-11, childMode.ts) going on or off for the account
// this app is in — here, on another device (the socket), or as an answer
// says — is treated the same way: the profile's lists are someone else's
// now. The kids lock follows, everything held is dropped, the app starts
// again from Home (Main is remounted) and a toast says why.
//
// THE VIEWER IS NEVER ASKED WHERE THE SERVER IS. Two addresses live in
// api.ts's SERVER_CANDIDATES and are tried in that order (src/serverPick.ts):
// nufurora.com first, and the house server only when nufurora.com does not
// answer — for this run; the next launch, and every Retry, starts at the first
// address again. The setup screen that used to ask is deleted.
//
// WHILE THE PING IS OUT, the server of last time is taken at its word: what the boot asks about the
// sign-in is asked beside the ping, and Home is made from this box's copy, hidden (React's Activity: made,
// but nothing in it runs or asks). When the ping and the sign-in are fine, it only has to be shown; when
// anything is otherwise (another server, another sign-in mode, a kids limit), it is all done again.
import React, {Activity, useEffect, useInsertionEffect, useMemo, useRef, useState} from 'react';
import './errors'; // the global error ring, installed once
import {clearProfileCaches} from './profileScope';
import {markLaunch, paintable, primedSnapshot, whenSnapshot} from './homeSnapshot';
import {disconnect, onMessage} from './realtime';
import {showToast} from './toast';
import {overlayOpen} from './overlay';
import {AppContext} from './AppContext';
import {ChildChange, fromAudience, fromWord, limitOf, onChildModeChanged, own, toastFor} from './childMode';
import {closeOverlay} from './overlay';
import {AppState} from 'react-native';
import {isHeld} from './realtime';
import {
  api,
  ApiError,
  believe,
  forgetHomeRead,
  getAuthMode,
  getBaseUrl,
  onLockedOut,
  sendRefused,
  onSigninRequired,
  onPasswordResetRequired,
  onAudienceChange,
  resolveServer,
  saidBy,
  SERVER_CANDIDATES,
  setActiveProfile,
  setBaseUrl,
  setSession,
  setToken,
} from './api';
import {noAnswer} from './authFlow';
import {isPhone} from './formFactor';
import {JUST_READ_MS, loadMe} from './navSection';
import {startRead} from './startRead';
import {
  changeServer,
  forgetSignIns,
  saveSaid,
  saveAuthSession,
  saveServerUrl,
  saveProfile,
  saveKidsLock,
  loadKidsLock,
  clearKidsLock,
  clearProfile,
  saveMustReset,
  Session,
} from './storage';

/** What each app draws for each stage of the boot (the rules are AppRoot's). */
export type RootUi = {
  /** Around every stage (the TV's logical canvas; the phone's safe-area frame). */
  Frame: React.ComponentType<{children?: React.ReactNode}>;
  /** Finding the server; `note` once it is taking a while (the phone's patient first launch). */
  Loading: React.ComponentType<{note?: string}>;
  /** Neither server address answered. */
  Offline: React.ComponentType<{onRetry: () => void; /** set while a film saved on this phone plays: nothing takes its place */ busy: React.MutableRefObject<boolean>}>;
  /** The admin banned this address (`reason` in the admin's words, may be empty). */
  Banned: React.ComponentType<{reason: string; onRetry: () => void}>;
  /** The profile wall (open / transition). */
  Gate: React.ComponentType<{
    onChosen: (profileId: string, token: string | null, sid?: string | null, extra?: SignInExtra) => void;
    notice: string;
  }>;
  /** The sign-in screen (closed mode, or anyone preferring it). */
  SignIn: React.ComponentType<{
    onSignedIn: (profileId: string, token: string, sid: string, extra?: SignInExtra) => void;
    notice: string;
  }>;
  /** The forced new password. */
  NewPassword: React.ComponentType<{
    profileId: string;
    current: string | null;
    onDone: (token: string | null, sid: string | null) => void;
    onSignOut: () => void;
  }>;
  /** Signed in, inside a profile: the app itself (inside AppContext). */
  Main: React.ComponentType;
  /** Once per run of the root (the TV: the launcher link it was opened with). */
  onRun?: () => void;
  /** A profile is being left (the TV: its rows leave the TV's home screen). */
  onLeaveProfile?: () => void;
  /** This device has no line at all (a phone in airplane mode): no server is looked for. */
  noLine?: () => Promise<boolean>;
};

// How long the offline screen waits before it looks again (and up to half as long again, so that a
// house of TVs does not come back in one moment).
const LOOK_AGAIN_MS = 6000;
// A question asked beside the ping that has no answer this long after it is asked again.
const BESIDE_MS = 1500;
// The sign-in is known to be fine and the hidden Home is nearly made: it is waited for this long at most.
// (React would throw away what it has of it and begin again: the slower the box, the dearer that is.)
const NEARLY_MS = 2500;
/** Said when what stands before it in a hidden tree is there: of all effects, this one runs in one. */
const Made = ({done}: {done: () => void}) => {
  useInsertionEffect(done, [done]);
  return null;
};
type Stage = 'loading' | 'offline' | 'gate' | 'login' | 'home' | 'reset' | 'banned';
// What a sign-in says beside the profile and its token: the admin wants a new
// password picked (`typed` is the password just entered, when one was).
export type SignInExtra = {mustReset?: boolean; typed?: string | null};

export default function AppRoot({ui}: {ui: RootUi}) {
  // A new run of the root (a new Activity — Back from Home ends one but keeps
  // the process): the launcher link it was opened with is opened (homeScreen.ts).
  const run = useRef(0);
  if (!run.current) {
    run.current = 1;
    ui.onRun?.();
  }
  const [stage, setStage] = useState<Stage>('loading');
  // Bumped by the offline state's Retry, so boot runs again.
  const [boot, setBoot] = useState(0);
  const [tries, setTries] = useState(0); // how often nobody answered
  const quiet = useRef(false);
  const busy = useRef(false); // a film saved on this phone plays
  const [session, setLocal] = useState<Session>({
    serverUrl: null,
    profileId: null,
    token: null,
    session: null,
  });
  // Why the viewer is looking at the wall / the sign-in screen again (a kick,
  // a sign-out from another device) — shown there, cleared once they are in.
  const [notice, setNotice] = useState('');
  // The ban's reason, in the admin's words.
  const [banReason, setBanReason] = useState('');
  // what the loading screen says while the server is taking a while to answer
  const [loadingNote, setLoadingNote] = useState('');
  // The forced reset: whose, and the password that was just typed (null when
  // the TV never saw one — QR pairing, Google).
  const [reset, setReset] = useState<{profileId: string; typed: string | null} | null>(null);
  const wasBanned = useRef(false);
  const stageRef = useRef<Stage>('loading');
  stageRef.current = stage;
  const profileRef = useRef<string | null>(null);
  profileRef.current = stage === 'home' ? session.profileId : null;
  // Children mode: the account's limit as this app last knew it (undefined:
  // not known yet), and a counter that remounts the app when it changes.
  const kidsRef = useRef<number | null | undefined>(undefined);
  const [epoch, setEpoch] = useState(0);
  // The profile Home is being made for, hidden, while the server is asked.
  const [ahead, setAhead] = useState<string | null>(null);
  const making = useRef<{whole: Promise<void>; done: () => void} | null>(null);
  const signedOuts = useRef(0); // (how often the server said so: a start that was on its way in stops)

  // Boot: restore whatever we remembered and jump to the furthest valid stage.
  // The saved server URL decides nothing: the known addresses are tried in
  // their own order and the one that answers is saved (resolveServer). Only
  // when none answers does the offline state appear.
  useEffect(() => {
    // Cancellation guard: two Retry presses used to run two boots in parallel,
    // and the slower one's `offline` verdict could land AFTER the faster one
    // had already reached home.
    let alive = true;
    // (looked for by itself, the waiting page stays up until it is found)
    const byItself = quiet.current;
    quiet.current = false;
    if (!byItself) setStage('loading');
    setAhead(null);
    making.current = null;
    const none = () => {
      setStage('offline');
      setTries(n => n + 1);
    };
    // (and nothing that was opened on it since goes away with it: it is looked for again after that)
    const go = (to: Stage) => (byItself && (busy.current || overlayOpen()) ? none() : setStage(to));
    (async () => {
      markLaunch('boot');
      const [s, said, owed] = await startRead();
      const who = s.profileId;
      const closed = said?.authMode === 'closed';
      // (a phone is carried into other houses: over plain http something else may stand at that address there)
      const known = !isPhone() || !!said?.url.startsWith('https:');
      const trusted = !byItself && !!who && !!said && known && said.url === s.serverUrl && (!closed || !!s.session);
      let me: ReturnType<typeof api.me> | undefined;
      let unlock: ReturnType<typeof api.profileTokenFromSession> | undefined;
      let state: ReturnType<typeof api.state> | undefined;
      forgetHomeRead(); // (of a start before this one)
      const base = getBaseUrl();
      if (trusted && alive) {
        setBaseUrl(said.url);
        believe(said);
        setToken(s.token);
        setSession(s.session);
        setActiveProfile(who);
        if (closed) [me, unlock] = [api.me(), api.profileTokenFromSession()];
        else state = api.state(who);
        for (const p of [me, unlock, state]) p?.catch(() => {}); // (heard below, or not wanted any more)
        whenSnapshot(who).then(got => {
          if (!alive || stageRef.current !== 'loading') return;
          if (!paintable(who, got)) {
            // Nothing of theirs that may be shown (the TV was off since the day before yesterday): it is the
            // server's Home they will wait for. It is asked for the moment they are known to be in, not when its
            // page has been made, and that page finds it on its way.
            const isIn = closed ? me!.then(w => !!w.user) : state!.then(() => true);
            isIn.then(yes => (yes && alive && stageRef.current === 'loading' ? api.home(who) : null)).catch(() => {});
            return;
          }
          let done = () => {};
          const whole = new Promise<void>(r => (done = r));
          making.current = {whole, done};
          whole.then(() => markLaunch('made'));
          markLaunch('kept');
          setAhead(who);
        });
      }
      // No saved URL is not a special case any more: the addresses are in code.
      setLoadingNote('');
      const live = await Promise.race([
        resolveServer(s.serverUrl, (round, spent) => {
          markLaunch(`round${round}`, `after ${spent}ms`);
          if (alive) setLoadingNote('Still connecting…');
        }),
        new Promise<null>(done => ui.noLine?.().then(none => none && done(null))),
      ]);
      markLaunch('server', live ? 'found' : 'none');
      if (!alive) return;
      if (!live) {
        setBaseUrl(base);
        setLocal(s);
        // A banned address is refused by the server's HTTP side as well, so
        // "Try again" on the ban screen finds no server: that is still the
        // ban, not an outage.
        if (wasBanned.current) go('banned');
        else none();
        return;
      }
      wasBanned.current = false;
      // (what is written down on the way in is not waited for, here and below: the person waits for Home)
      if (live !== s.serverUrl) saveServerUrl(live);
      setBaseUrl(live);
      // (an address of an app before this one is no other server: only the two of today are)
      if (live !== s.serverUrl && SERVER_CANDIDATES.includes(s.serverUrl || '')) Object.assign(s, await changeServer(s, live));
      if (!alive) return;
      setToken(s.token);
      setSession(s.session);
      const mode = getAuthMode(); // captured by the ping that found the server
      const says = saidBy(live);
      if (says) {
        const now = {url: live, authMode: says.authMode, imgBlur: says.imgBlur, hosts: says.hosts};
        if (JSON.stringify(now) !== JSON.stringify(said)) saveSaid(now);
      }
      // What was asked beside the ping counts when it was this server and this sign-in mode, and it said yes or
      // no. (While a server starts, what stands before it answers 502: the ping went on until it was up.)
      const same = trusted && live === said.url && mode === said.authMode;
      const had = <T,>(p: Promise<T> | undefined, ask: () => Promise<T>): Promise<T> =>
        p && same
          ? Promise.race([p, new Promise<never>((_, no) => setTimeout(no, BESIDE_MS))]).catch(e => {
              if (e instanceof ApiError && [401, 403].includes(e.status)) throw e;
              return ask();
            })
          : ask();
      // THE FORCED RESET SURVIVES A RELAUNCH — because the SERVER says so
      // (lib/resetgate.js): the credentials this TV holds are restricted until
      // a new password is saved, /api/me answers {passwordResetRequired,
      // resetProfile} and everything else is refused with
      // {passwordResetRequired:true}. That answer is what lands the TV on the
      // new-password screen. The note this box kept (`owed`, from before the
      // server enforced it) decides nothing any more — a password changed on
      // the phone must not be asked for again here — and is dropped once the
      // server lets the profile in.
      // What is known now is said in one go with the page it is for: drawing this root while the hidden Home is
      // made throws away what there is of it, and it is begun again.
      const land = async (now: Session, forced = false) => {
        const profileId = now.profileId!;
        const inAs = () => {
          setLocal(now);
          setNotice(''); // (they are in: why they had to start over is not for the next time somebody leaves)
        };
        if (forced) {
          inAs();
          setReset({profileId, typed: null});
          go('reset');
        } else {
          if (owed) saveMustReset(null);
          if (!same) forgetHomeRead();
          // (Home was made for somebody else's limit, or for another server: made again)
          if (!paintable(profileId, primedSnapshot(profileId))) setEpoch(n => n + 1);
          markLaunch('profile');
          const outs = signedOuts.current;
          if (making.current && profileId === who) await Promise.race([making.current.whole, new Promise<void>(r => setTimeout(() => r(), NEARLY_MS))]);
          if (!alive || outs !== signedOuts.current) return;
          inAs();
          go('home');
        }
      };
      const resetRefused = (e: unknown) => e instanceof ApiError && !!e.passwordResetRequired;
      // No answer (a line that fell silent between two questions, a server just starting) says nothing about
      // the sign-in: it is kept, and the page that goes in by itself once the server answers waits for it.
      const keep = () => {
        setLocal({...s, serverUrl: live});
        none();
      };

      // CLOSED mode (prompt 10): the picker is gone — a session is the only
      // way in. Validate the stored one, then mint a fresh unlock token from
      // it (tokens live in server RAM and die on restart; the session is what
      // survives). No session, or a dead one, means the login screen.
      if (mode === 'closed') {
        if (s.session) {
          try {
            const who = await had(me, api.me);
            if (!alive) return;
            // A must-reset session: alive, restricted, and all the
            // new-password screen needs (it saves with it and is handed the
            // fresh session and token back). `user` is null in this answer.
            if (who.passwordResetRequired && who.resetProfile?.id) {
              const pid = who.resetProfile.id;
              setActiveProfile(pid);
              land({...s, serverUrl: live, profileId: pid}, true);
              return;
            }
            if (who.user) {
              let t: {profileId: string; token: string | null};
              try {
                t = await had(unlock, api.profileTokenFromSession);
              } catch (e) {
                // held back until a new password is set: the session is
                // alive, and it is all the new-password screen needs
                if (!resetRefused(e) || !who.user.profileId) throw e;
                t = {profileId: who.user.profileId, token: null};
              }
              if (!alive) return;
              setToken(t.token);
              setActiveProfile(t.profileId);
              saveProfile(t.profileId, t.token);
              land({...s, serverUrl: live, profileId: t.profileId, token: t.token}, !t.token || !!who.user.mustReset || !!who.mustReset);
              return;
            }
          } catch (e) {
            if (!alive) return;
            if (noAnswer(e)) return keep();
          }
          // Dead/revoked session: forget it so nothing keeps sending it.
          setSession(null);
          await saveAuthSession(null);
          if (!alive) return;
        }
        setLocal({...s, serverUrl: live, profileId: null, token: null, session: null});
        go('login');
        return;
      }

      // Validate the remembered profile session. Unlock tokens live in server
      // RAM, so after a server restart the saved token is silently dead — the
      // app then "worked" but got the NON-personalized home (no My List, no
      // Continue Watching, stream rows missing). Catch that here and drop to
      // the gate instead so the user re-enters the profile properly.
      if (s.profileId) {
        try {
          const pid = s.profileId;
          // 200 = profile accessible with this token
          await had(state, () => {
            api.stateAnew(); // (not the one that hangs, or was asked of another server)
            return api.state(pid);
          });
          if (!alive) return;
        } catch (err) {
          if (!alive) return;
          if (noAnswer(err)) return keep();
          // Refused because a new password is owed — not because the token is
          // dead: straight to that screen, still as this profile.
          if (resetRefused(err)) {
            setActiveProfile(s.profileId);
            land({...s, serverUrl: live}, true);
            return;
          }
          // A live session can revive the profile with no password typing: it
          // was minted by the very password the gate would ask for.
          if (s.session) {
            try {
              const t = await api.profileTokenFromSession();
              if (!alive) return;
              // (somebody else's, who signed in here before: it opens neither this profile nor, unasked, theirs)
              if (t.profileId !== s.profileId) throw new ApiError(403, 'not theirs');
              setToken(t.token);
              setActiveProfile(t.profileId);
              saveProfile(t.profileId, t.token);
              land({...s, serverUrl: live, profileId: t.profileId, token: t.token});
              return;
            } catch (e) {
              if (!alive) return;
              if (noAnswer(e)) return keep();
              // The server REFUSED the session (revoked by a kick or by "sign
              // out everywhere else", or run out): it is dead — stop sending
              // it. A request that merely did not get through proves nothing.
              if (e instanceof ApiError && e.status === 401) {
                setSession(null);
                await saveAuthSession(null);
                if (!alive) return;
                s.session = null;
              }
            }
          }
          await clearProfile();
          setToken(null);
          setLocal({...s, serverUrl: live, profileId: null, token: null});
          go('gate');
          return;
        }
      }

      // Said BEFORE the screens mount (their first requests go out from their
      // own effects, which run ahead of any effect here): every request from
      // now on names the profile — see setActiveProfile in api.ts. This is the
      // path a kids profile takes after a server restart: its unlock token is
      // dead, the profile needs none to open, and the name alone keeps the
      // server filtering.
      setActiveProfile(s.profileId);
      if (s.profileId) console.log('[kids] boot: back in profile', s.profileId, '(X-Profile set)');
      // A HOUSE WITH ONE PROFILE AND NO PASSWORD ON IT has nothing to choose:
      // straight in, as the website does at start (public/js/main.js — a lone
      // profile, not admin-locked, no password). Only here, at start: after
      // "Switch profile" the wall is what was asked for. Anything short of a
      // clean unlock (the household PIN is wanted, the server refuses, no
      // answer) leaves it to the wall, which fails closed as before.
      if (!s.profileId) {
        try {
          const list = await api.profiles();
          if (!alive) return;
          const only = list.length === 1 ? list[0] : null;
          if (only && !only.locked && !only.hasPassword) {
            const res = await api.unlock(only.id, '');
            if (!alive) return;
            if (res.token) {
              if (only.kids) await saveKidsLock({id: only.id, maxAge: only.kids.maxAge});
              setToken(res.token);
              setActiveProfile(only.id);
              saveProfile(only.id, res.token);
              if (res.mustReset) saveMustReset(only.id);
              land({...s, serverUrl: live, profileId: only.id, token: res.token}, !!res.mustReset);
              return;
            }
          }
        } catch {
          if (!alive) return;
        }
      }
      if (s.profileId) land({...s, serverUrl: live});
      else {
        setLocal({...s, serverUrl: live});
        go('gate');
      }
    })();
    return () => {
      alive = false;
    };
  }, [boot]);

  // From the gate (open/transition). `sid` rides along when the unlock of a
  // claimed profile signed the device in (MUST #3 — the silent migration).
  const enter = (extra: SignInExtra | undefined, profileId: string) => {
    setNotice('');
    // The admin asked for a new password at the next sign-in: that screen
    // first (screens/NewPassword.tsx). The sign-in itself is complete.
    if (extra?.mustReset) {
      saveMustReset(profileId); // so a relaunch comes back to it
      setReset({profileId, typed: typeof extra.typed === 'string' ? extra.typed : null});
      setStage('reset');
    } else {
      setStage('home');
    }
  };
  const onChosen = (profileId: string, token: string | null, sid?: string | null, extra?: SignInExtra) => {
    clearProfileCaches(); // nothing of whoever was here before
    setToken(token);
    setActiveProfile(profileId);
    if (sid) {
      setSession(sid);
      saveAuthSession(sid);
    }
    saveProfile(profileId, token);
    setLocal(s => ({...s, profileId, token, session: sid || s.session}));
    enter(extra, profileId);
  };

  // From the login screen (closed mode, or anyone preferring QR/typed login).
  const onSignedIn = (profileId: string, token: string, sid: string, extra?: SignInExtra) => {
    clearProfileCaches();
    setToken(token);
    setActiveProfile(profileId);
    setSession(sid);
    saveAuthSession(sid);
    saveProfile(profileId, token);
    setLocal(s => ({...s, profileId, token, session: sid}));
    enter(extra, profileId);
  };

  // The new password is saved: on to the app. Saving it ended every unlock
  // token of the profile, so the screen hands up a fresh one.
  const onResetDone = async (token: string | null, sid: string | null) => {
    const profileId = reset?.profileId;
    setReset(null);
    await saveMustReset(null);
    if (profileId && token) {
      setToken(token);
      await saveProfile(profileId, token);
    }
    if (sid) {
      setSession(sid);
      await saveAuthSession(sid);
    }
    setLocal(s => ({...s, token: token || s.token, session: sid || s.session}));
    setStage('home');
  };

  // The other way off the new-password screen: sign out of this TV. The
  // reset stays owed on the server — the next sign-in asks again.
  const onResetSignOut = async () => {
    setReset(null);
    await saveMustReset(null);
    clearProfileCaches();
    forgetSignIns();
    api.logout().catch(() => {});
    setSession(null);
    await saveAuthSession(null);
    await clearProfile();
    setLocal(s => ({...s, profileId: null, token: null, session: null}));
    setStage(getAuthMode() === 'closed' ? 'login' : 'gate');
  };
  // The server refused a request until a new password is set (a forced reset
  // made while this TV was in the app): the screen goes up over whatever was
  // on. The TV holds no typed password here, so the screen asks for it.
  // Said two ways: a refused request (401 {passwordResetRequired, profileId})
  // and the socket's own {type: "password_reset_required", profileId}.
  useEffect(() => {
    const raise = (whose: string | null) => {
      const pid = profileRef.current;
      if (!pid || stageRef.current !== 'home') return;
      // (somebody else's reset is not this TV's business: a stale cookie of
      // another profile is taken off the request by the server itself)
      if (whose && whose !== pid) return;
      saveMustReset(pid);
      closeOverlay();
      setReset({profileId: pid, typed: null});
      setStage('reset');
    };
    onPasswordResetRequired(raise);
    const off = onMessage('password_reset_required', d => raise(typeof d.profileId === 'string' ? d.profileId : null));
    return () => {
      onPasswordResetRequired(null);
      off();
    };
  }, []);

  // THE SIGN-IN WAS TAKEN AWAY (or may have been): say why and start over
  // from boot. Boot validates what this TV still holds — a dead session is
  // forgotten, a dead token means the wall — and lands where the TV belongs.
  // Nothing loops: the socket is not reconnected by itself after a kick
  // (realtime.ts `halted`); only the boot that follows opens a new one.
  const leaveFor = (why: string) => {
    setNotice(why);
    showToast(why, 8000); // seen if boot lands straight back in the app
    clearProfileCaches();
    setBoot(n => n + 1);
  };
  const leaveRef = useRef(leaveFor);
  leaveRef.current = leaveFor;
  useEffect(() => {
    let checking = false;
    let met = false;
    const ask = () => {
      const pid = profileRef.current;
      // (no such page is also what an older server says of the question itself: only the history's word counts)
      if (pid && stageRef.current === 'home') api.childMode(pid).catch(e => void (e?.status === 404 && api.state(pid).catch(() => {})));
    };
    // This profile is shut to the TV (api.ts says when): the wall, which asks for its password. Not over a film.
    onLockedOut((of, gone) => {
      if (checking || stageRef.current !== 'home' || of !== profileRef.current || busy.current || isHeld()) return;
      leaveRef.current(gone ? 'This profile was deleted' : 'You were signed out — sign in again.');
    });
    // Home is refused nothing, it only loses its rows: so it is asked once when the server is back, and when the TV is.
    // (Also behind a film: Home is read when that is left, and then leads to the wall.)
    const awake = AppState.addEventListener('change', now => now === 'active' && ask());
    const offs = [
      onMessage('welcome', () => {
        if (met) ask();
        met = true;
      }),
      // An admin signed this person out (People → Sign out, a forced reset)
      // or dropped this one socket. The server's reason is written for the
      // viewer; a bare kick has none.
      onMessage('kicked', d => leaveRef.current(String(d.reason || '') || 'Signed out by the admin')),
      // Banned: this address is refused from now on. Stop; nothing to retry
      // into (every request would be refused the same way).
      onMessage('banned', d => {
        disconnect();
        clearProfileCaches();
        wasBanned.current = true;
        setBanReason(String(d.reason || ''));
        setStage('banned');
      }),
      // "Sign out everywhere else", pressed on another device of this
      // profile. It ended every other session and unlock token — but this TV
      // may still be fine (a profile with no password). So ask the server,
      // once, with what the TV holds, and leave only when refused.
      onMessage('profile_signed_out', async d => {
        const pid = profileRef.current;
        if (!pid || String(d.profileId || '') !== pid || checking) return;
        checking = true;
        try {
          await api.state(pid);
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) leaveRef.current('This profile was signed out from another device');
        } finally {
          checking = false;
        }
      }),
    ];
    return () => {
      offs.forEach(off => off());
      awake.remove();
      onLockedOut(null);
    };
  }, []);
  // The places of a film that went on meanwhile: its owner is in again.
  useEffect(() => {
    if (stage === 'home' && session.profileId) sendRefused(session.profileId);
  }, [stage, session.profileId]);

  // The wall answered 401 {signinRequired:true} mid-session — the mode was
  // flipped to closed, or this session was revoked. Credentials are dead:
  // clear them and show the login screen. Registered once; api.ts debounces.
  //
  // `signedOut` (server 1.6.91): the credential this TV presented was ended
  // by the admin (a kick, a forced reset) — said in EVERY sign-in mode. The
  // TV goes where a signed-out TV belongs: the profile wall while the house
  // is open / in transition, the sign-in screen when it is closed.
  //
  // (A must-reset refusal never arrives here: api.ts reads
  // passwordResetRequired first. And on the new-password screen a plain
  // "sign in first" is not a reason to throw away the credentials that
  // screen saves with — only a real sign-out is.)
  useEffect(() => {
    onSigninRequired(({signedOut}) => {
      // (nor over a film that plays from this phone: the next look for the server settles it)
      if ((stageRef.current === 'reset' || busy.current) && !signedOut) return;
      signedOuts.current += 1;
      clearProfileCaches();
      setToken(null);
      setSession(null);
      saveAuthSession(null).catch(() => {});
      clearProfile().catch(() => {});
      setReset(null);
      setLocal(s => ({...s, profileId: null, token: null, session: null}));
      if (signedOut) setNotice(n => n || 'You were signed out — sign in again.');
      setStage(signedOut && getAuthMode() !== 'closed' ? 'gate' : 'login');
    });
    return () => onSigninRequired(null);
  }, []);

  // ---- children mode: follow the account ----
  const applyChild = async (c: ChildChange) => {
    const pid = profileRef.current;
    if (!pid || c.profileId !== pid) return;
    const now = c.kids ? c.kids.maxAge : null;
    const known = kidsRef.current;
    if (known !== undefined && known === now) return;
    kidsRef.current = now;
    console.log('[kids] children mode', now === null ? 'off' : `on at ${now}`, 'for', pid);
    if (c.kids) await saveKidsLock({id: pid, maxAge: c.kids.maxAge});
    else await clearKidsLock();
    clearProfileCaches(); // the lists held were someone else's
    closeOverlay(); // (and so is what a sheet shows)
    setEpoch(n => n + 1);
    const t = toastFor(known === undefined ? (now === null ? 0 : null) : known, now, c.note);
    if (t) showToast(t, 6000);
  };
  const applyRef = useRef(applyChild);
  applyRef.current = applyChild;
  useEffect(() => {
    if (stage !== 'home' || !session.profileId) {
      kidsRef.current = undefined;
      return;
    }
    const pid = session.profileId;
    let live = true;
    // what the account is now, without moving anything (entering it took care of the rest). The record the
    // rail and the settings are reading in this same moment: everybody's profiles are asked for once.
    loadMe(pid, JUST_READ_MS).then(me => {
      if (me && live && profileRef.current === pid && kidsRef.current === undefined) {
        const k = limitOf(me);
        kidsRef.current = k ? k.maxAge : null;
        // (it was switched on or off elsewhere while this app was closed: the lock kept here follows)
        if (k) saveKidsLock({id: pid, maxAge: k.maxAge});
        else loadKidsLock().then(lock => (lock?.id === pid ? clearKidsLock() : undefined));
      }
    });
    const recheck = () =>
      api
        .profiles()
        .then(list => {
          const me = list.find(p => p.id === pid);
          if (me) applyRef.current({profileId: pid, kids: limitOf(me)});
        })
        .catch(() => {});
    const offs = [
      onChildModeChanged(c => applyRef.current(c)),
      // another device of the account (or the admin's page) switched it
      onMessage('child_mode', d => {
        const c = fromWord(d, pid);
        if (c && !own.asking) applyRef.current(c);
      }),
    ];
    // an answer filtered for another audience than the one known: ask the server
    onAudienceChange((who, said) => {
      if (who !== pid || own.asking || kidsRef.current === undefined) return;
      const k = fromAudience(said);
      if ((k ? k.maxAge : null) !== kidsRef.current) recheck();
    });
    return () => {
      live = false;
      offs.forEach(off => off());
      onAudienceChange(null);
    };
  }, [stage, session.profileId]);

  // The server that comes back is walked into without a press, but not over a film or a sheet.
  useEffect(() => {
    if (stage !== 'offline') return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      timer = setTimeout(async () => {
        const live = await resolveServer();
        if (!alive) return;
        if (!live || busy.current || overlayOpen()) return look();
        quiet.current = true;
        setBoot(n => n + 1);
      }, LOOK_AGAIN_MS * (1 + Math.random() / 2));
    };
    look();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [stage, tries]);

  const switchProfile = async () => {
    // this profile's rows leave the TV's home screen with it — and everything
    // else held in memory for it (the request cache, warmed lists, the AI
    // page's answer, its settings…): the next profile must be handed nothing
    // of this one's. Again once the screens have unmounted (the effect below).
    ui.onLeaveProfile?.();
    clearProfileCaches();
    forgetSignIns();
    await clearProfile();
    // Two frames, so that whatever those lines changed on the page is drawn before the page goes. A view
    // that moves to another parent in the frame its screen is taken away closes the whole app
    // ("The specified child already has a parent", the phone's Switch profile, 2026-12-23).
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    // Deliberately NOT setToken(null) here: the navigator is still mounted at
    // this point, and the Player's unmount cleanup saves the current playback
    // position — clearing the api token first made that final save go out
    // without X-Profile-Token, a silent 403 on any protected profile, so
    // switching profiles mid-film lost your place. The effect below clears the
    // token AFTER the stage change has committed (and the unmount saves have
    // been dispatched with the old token).
    // In CLOSED mode there is no picker — switching profile means switching
    // ACCOUNT, so it is a real sign-out: revoke the session server-side
    // (best-effort) and forget it, then show the login screen.
    if (getAuthMode() === 'closed') {
      api.logout().catch(() => {});
      setSession(null);
      await saveAuthSession(null);
      setLocal(s => ({...s, profileId: null, token: null, session: null}));
      setStage('login');
      return;
    }
    setLocal(s => ({...s, profileId: null, token: null}));
    setStage('gate');
  };
  useEffect(() => {
    if (stage === 'gate' || stage === 'login') {
      // (the screens are gone now: whatever they read on the way out goes too)
      clearProfileCaches();
      setToken(null);
      // (same timing as the token, for the same reason: the Player's unmount
      // save has gone out by now)
      setActiveProfile(null);
    }
  }, [stage]);

  const {Frame, Loading, Offline, Banned, Gate, SignIn, NewPassword, Main} = ui;
  const inside = stage === 'home' ? session.profileId : stage === 'loading' ? ahead : null;
  // The app itself, made once: this root is drawn again for reasons of its own (the hidden Home is shown, a line on
  // the loading page), and a new context would draw every screen again with it.
  const app = useMemo(
    () =>
      inside ? (
        <AppContext.Provider value={{profileId: inside, switchProfile}}>
          <Main key={`main-${epoch}`} />
          {making.current ? <Made done={making.current.done} /> : null}
        </AppContext.Provider>
      ) : null,
    [inside, epoch], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return (
    <Frame>
      {stage === 'loading' ? <Loading note={loadingNote} /> : null}
      {stage === 'offline' ? <Offline onRetry={() => setBoot(n => n + 1)} busy={busy} /> : null}
      {stage === 'gate' ? <Gate onChosen={onChosen} notice={notice} /> : null}
      {stage === 'login' ? <SignIn onSignedIn={onSignedIn} notice={notice} /> : null}
      {stage === 'reset' && reset ? (
        <NewPassword
          profileId={reset.profileId}
          current={reset.typed}
          onDone={onResetDone}
          onSignOut={onResetSignOut}
        />
      ) : null}
      {stage === 'banned' ? <Banned reason={banReason} onRetry={() => setBoot(n => n + 1)} /> : null}
      {inside ? (
        <Activity key={inside} mode={stage === 'home' ? 'visible' : 'hidden'}>
          {app}
        </Activity>
      ) : null}
    </Frame>
  );
}
