// Watching together. Calm by design: land on the others when joining, then follow each act (a play, a
// pause on the same frame, a jump that everyone lands on and starts from together). Between acts nobody
// is moved and the film's speed is never touched: one quiet look every twenty minutes, and a screen far
// off is moved at once. A screen whose film stalls says so, and the others wait. (Rules: partySync.ts.)
import {useEffect} from 'react';
import {AppState} from 'react-native';
import {
  askMore,
  backInParty,
  createParty,
  joinParty,
  leaveParty,
  myPartyName,
  nextHost,
  onPartyEnded,
  onPartyItem,
  onPartyReact,
  onPartyState,
  onPartyUpdate,
  party,
  PartyStateMsg,
  sayAside,
  sendPartyBuffering,
  sendPartyState,
  serverNow,
} from '../../party';
import type {PartyItem} from '../../api';
import {ltr} from '../../householdRecs';
import {decide, landTolerance, startsIn, SYNC, SyncState, targetOf} from '../../partySync';
import {isOpen as socketOpen} from '../../realtime';
import {track} from '../../usage';
import {fmt, PHONE, Session} from '../session';
import {fileOf} from './label';
import {sleepsAfter} from './sleeping';

// How far ahead of the others a frame is held before it is set going: more than the slowest seek here.
const HOLD_MS = 2000;
const LAND_LOOK_MS = 2500;
// How far ahead of the others a film that joins them is opened: about what it takes to its first picture.
const OPEN_AHEAD_S = PHONE ? 2 : 3;

type Timer = ReturnType<typeof setTimeout> | null;

const makeSync = (p: Session) => {
  let startTimer: Timer = null;
  let lookTimer: Timer = null;
  let holding = false; // a held frame waits for the others' film
  let timed = false; // the last landing was a timed start
  let givenUp = false; // the others went on without this screen: they are asked to wait again once it has caught up
  // From "play" on a ready frame to the picture moving, on this TV: such a start goes this much early.
  let startLag = 0.12;

  const stopStart = () => {
    if (startTimer) clearTimeout(startTimer);
    startTimer = null;
  };
  const stop = () => {
    stopStart();
    holding = false;
    if (lookTimer) clearTimeout(lookTimer);
    lookTimer = null;
  };
  // Over for this one: a film that stood only for the others goes on.
  const free = () => {
    const stood = !!startTimer || p.s.waiting.length > 0;
    stop();
    givenUp = p.partyStalled = false;
    p.pendingLand = p.follow = null;
    p.partyCode = undefined; // ("Try again" does not go back to them)
    p.set({party: null, waiting: [], ...(stood && !p.unseen() ? {paused: false} : null)});
  };
  const heavy = () => p.s.onServer || p.isTorrent;
  const settling = () => p.s.buffering || p.pendingSeek != null;
  // Its film is not there: the others wait for it, where it is or is on its way to.
  const stall = () => {
    p.partyStalled = true;
    if (!givenUp) sendPartyBuffering(true, p.s.seekPreview ?? p.time());
  };
  // It is there again. (They have gone on without it: to where they are now.)
  const ready = () => {
    p.partyStalled = false;
    if (givenUp) apply(landing(p.ours()!), false);
    else sendPartyBuffering(false, p.time());
  };

  // A moment after landing: where is this screen really? Off by more than the landing allows: land
  // again, twice at most. `line`: a start together's own instant, which is the measure for the one who
  // leads (the party's state is by then where its own film is).
  const look = (fixes: number, line: SyncState, delay = LAND_LOOK_MS, waits = 0) => {
    if (lookTimer) clearTimeout(lookTimer);
    lookTimer = setTimeout(() => {
      lookTimer = null;
      if (p.gone || !p.ours() || !p.s.uri) return;
      const st = line && party.role === 'host' ? line : p.ours()!.state;
      if (!st || !st.playing || startsIn(st, serverNow()) > 0) return;
      if (settling() || startTimer) {
        if (waits < 8) look(fixes, line, 1500, waits + 1);
        return;
      }
      if (p.s.paused) return;
      givenUp = false; // (it moves, with them)
      const drift = p.time() - targetOf(st, serverNow());
      console.log(`[party] landed ${drift >= 0 ? '+' : ''}${drift.toFixed(2)} s from the party (after ${fixes} correction${fixes === 1 ? '' : 's'})`);
      // a small miss of a timed start teaches how long this TV takes; a big one is something else
      if (timed && !heavy() && Math.abs(drift) < 0.4) startLag = Math.min(0.35, Math.max(0, startLag - drift));
      timed = false;
      if (Math.abs(drift) <= landTolerance(heavy()) || fixes >= 2) return;
      if (heavy()) {
        p.partyEcho = Date.now() + 1500;
        p.seekNow(targetOf(st, serverNow()), false);
        return;
      }
      if (!waitHere(st)) holdAndGo(st);
      look(fixes + 1, line, HOLD_MS + LAND_LOOK_MS);
    }, delay);
  };

  // Landing on a film played as it is: hold a frame a little ahead of the others and set it going when
  // their film gets there. A moving seek misses here, because how long a seek takes is all over the
  // place, while a start from a held frame hardly varies. A frame that is not there in time is held
  // once more, further on and longer; if that is not enough either, the others wait for this screen.
  const holdAndGo = (st: NonNullable<SyncState>, tries = 0) => {
    const ahead = HOLD_MS * (tries + 1);
    const aim = targetOf(st, serverNow()) + ahead / 1000;
    stopStart();
    holding = true;
    p.partyEcho = Date.now() + ahead + 1500;
    p.set({paused: true});
    p.seekNow(aim, false);
    startTimer = setTimeout(
      () => setGoing(st, tries),
      Math.max(0, (aim - targetOf(st, serverNow()) - startLag) * 1000),
    );
  };
  const setGoing = (st: NonNullable<SyncState>, tries: number) => {
    startTimer = null;
    holding = false;
    if (p.gone || !p.ours()?.state?.playing) return;
    timed = !settling();
    const late = !timed && !heavy(); // (a stream is not ordered again for that)
    if (late && !tries) return holdAndGo(st, 1);
    p.set({paused: false});
    if (late) stall();
  };
  // A little ahead of them already (opened there, or set going too early): the frame that is here waits
  // for them, no longer than one that is sought, and nothing is sought.
  const waitHere = (st: NonNullable<SyncState>) => {
    const at = p.time();
    const ahead = at - targetOf(st, serverNow());
    if (p.isTorrent || settling() || ahead <= SYNC.landOver || ahead > (heavy() ? OPEN_AHEAD_S + 1 : HOLD_MS / 1000 + 0.2)) return false;
    stopStart();
    holding = true;
    p.partyEcho = Date.now() + ahead * 1000 + 1500;
    p.clockCur = at;
    p.clockAt = Date.now();
    p.set({paused: true});
    startTimer = setTimeout(() => setGoing(st, 0), Math.max(0, (ahead - startLag) * 1000));
    return true;
  };

  const apply = (st: PartyStateMsg, announce: boolean) => {
    // Nobody else is in it any more: the party is where this film is.
    if (st.alone) return p.loaded ? sendPartyState(!p.s.paused, p.time(), 'sync') : undefined;
    if (st.gaveUp?.length) p.tell(`Going on without ${st.gaveUp.join(' and ')}. They will catch up`);
    // (they waited long enough for this screen: it plays what it gets, and lands on them when it can)
    if (st.gaveUp?.length && p.partyStalled) {
      givenUp = true;
      stopStart();
      holding = false;
      return p.set({waiting: [], paused: false});
    }
    // (they wait for this one, which is a player made anew: it says when it is there)
    if (st.rejoined && st.waiting?.includes(myPartyName() || '')) p.partyStalled = true;
    const slow = heavy();
    let now = p.time();
    const target = targetOf(st, serverNow());
    const tick = st.kind === 'sync' && !st.rejoined;
    // The leader's tick moves nobody who is not far off, and nobody at all while a frame is held, or while
    // the film is on its way to a place already (a tick comes every three seconds, a stream takes longer).
    if (tick && (holding || settling())) return;
    // (over here, and there: its last page stays)
    if (st.kind === 'sync' && p.over && Math.abs(now - Math.min(target, p.dur)) <= SYNC.farOver) return;
    const farOver = slow ? SYNC.farOverHeavy : SYNC.farOver;
    if (tick && st.playing === !p.s.paused && Math.abs(now - target) <= farOver) return;
    // (nobody waits for this screen at the new place yet: said again if it is late there too)
    if (st.kind === 'seek') p.partyStalled = false;
    else if (st.waiting?.includes(myPartyName() || '')) p.partyStalled = true; // (they do: its word crossed the jump)
    // (a stream that is being made there already is not asked for again: not for its own echo, nor for the
    // few seconds that passed until the others waited)
    const to = p.s.onServer && !tick ? p.s.seekPreview : null;
    if (to != null && Math.abs(to - target) <= farOver) now = target;
    stopStart();
    holding = false;
    p.set({waiting: st.kind === 'wait' ? st.waiting || [] : []});
    const lead = startsIn(st, serverNow());
    if (st.playing && lead > 0) {
      // A start together: on the frame now, moving when the clock gets there.
      p.partyEcho = Date.now() + lead + 1500;
      p.set({paused: true});
      if (Math.abs(now - (st.position || 0)) > (slow ? 3 : 0.05) && p.s.uri) p.seekNow(st.position || 0, false);
      const line = {playing: true, position: st.position || 0, at: st.at};
      startTimer = setTimeout(
        () => {
          startTimer = null;
          if (p.gone) return;
          // the frame is not there yet: starting now would be late by however long it takes
          if (!slow && settling() && p.ours()) {
            holdAndGo(party.role === 'host' ? line : p.ours()!.state || line);
            look(1, line, HOLD_MS + LAND_LOOK_MS);
            return;
          }
          timed = !slow && !p.s.buffering;
          p.set({paused: false});
        },
        Math.max(0, lead - (slow ? 0 : startLag * 1000)),
      );
      look(0, line, lead + LAND_LOOK_MS);
    } else {
      p.partyEcho = Date.now() + 1500;
      const allowed = st.rejoined
        ? landTolerance(slow)
        : st.kind === 'sync'
          ? farOver
          : slow
            ? SYNC.alignOverHeavy
            : st.playing
              ? SYNC.alignOver
              : 0.05;
      const off = Math.abs(now - target) > allowed && !!p.s.uri;
      // joining a film that plays, or a start together that came too late here
      const late = st.kind === 'resume' || st.kind === 'seek';
      const waits = st.rejoined && st.playing && (off || slow) && waitHere(st);
      if (waits || (off && (st.rejoined || late) && st.playing && !slow)) {
        if (!waits && !waitHere(st)) holdAndGo(st);
        look(1, late ? {playing: true, position: st.position || 0, at: st.at} : null, HOLD_MS + LAND_LOOK_MS);
      } else {
        if (off) p.seekNow(target + (st.playing && !slow ? SYNC.seekLead : 0), false);
        if (st.rejoined && st.playing) look(0, null);
        p.set({paused: !st.playing});
      }
    }
    if (announce && st.by && !st.self) {
      if (st.kind === 'pause') p.tell(ltr(`${st.by} paused`));
      else if (st.kind === 'play') p.tell(ltr(`${st.by} pressed play`));
      else if (st.kind === 'seek') p.tell(ltr(`${st.by} went to ${fmt(st.position || 0)}`));
    }
  };
  return {apply, stop, free, stall, ready, aboutToGo: () => !!startTimer};
};

/** The party as it is now, for a screen that lands on it. */
export const landing = (now: NonNullable<typeof party.current>): PartyStateMsg => {
  const waiting = now.waiting || [];
  return {...now.state!, now: serverNow(), kind: waiting.length ? 'wait' : 'sync', waiting, rejoined: true};
};

/** Where a film that joins them is opened: there already, a little ahead, when its first picture comes. */
export const openAt = (p: Session): number | null => {
  const st = p.pendingLand && !p.isTorrent ? party.current?.state : null;
  if (!st) return null;
  const at = targetOf(st, serverNow()) + (st.playing ? OPEN_AHEAD_S : 0);
  return p.dur ? Math.min(at, Math.max(0, p.dur - 10)) : at;
};
// Its film has begun, or somebody has moved it: there is a place to land on. (Made from the page of a film
// begun before it has a place too, but begins only with the film that asks here.)
const begun = (one: NonNullable<typeof party.current>) => !!one.state && (one.state.playing || (one.state.position > 0 && !party.fresh));
/** Out again: a leader hands over, and nobody else's film stops. */
const goOut = (one: NonNullable<typeof party.current>) => leaveParty({handover: party.role === 'host' && one.members.length > 1});

const syncs = new WeakMap<Session, ReturnType<typeof makeSync>>();

export const addTogether = (p: Session) => {
  const sync = makeSync(p);
  syncs.set(p, sync);
  p.applyParty = sync.apply;
  p.aboutToGo = sync.aboutToGo;
  p.ours = () => (party.current && p.s.party?.code === party.current.code ? party.current : null);
  p.unseen = () => p.away || !p.navigation.isFocused();
  // Put away, or under another page: the others go on without this one; nothing sets it going there.
  p.goAside = () => {
    sync.stop();
    if (p.ours() && !p.keepParty) sayAside(p.time());
  };
  // Back again: along to the title they went on to, or to where they are by now (the server knows).
  p.catchUp = () => {
    if (p.gone || p.unseen() || !p.ours()) return;
    const {follow} = p;
    p.follow = null;
    if (follow) follow();
    else backInParty();
  };

  p.partyItem = (): PartyItem => {
    const it = p.s.item;
    if (p.stream) return {...p.streamCard(), id: p.stream.id, cover: p.stream.cover ?? null, backdrop: p.stream.backdrop ?? null} as PartyItem;
    return {id: fileOf(p), title: it?.title || p.title, showTitle: it?.showTitle, season: it?.season, episode: it?.episode, cover: it?.cover ?? null, type: it?.type};
  };

  let making: Promise<unknown> | null = null;
  p.startParty = async (to = []) => {
    // (pressed again before the answer: the same party)
    if (making) {
      await making;
      if (to.length) askMore(to);
      return;
    }
    const made = createParty(p.partyItem(), to);
    making = made.catch(() => {});
    try {
      const one = await made;
      if (p.gone) return leaveParty(); // (left before the answer)
      p.set({party: one});
      track('feat', {f: 'party_start'});
      sendPartyState(!p.s.paused, p.time(), 'sync'); // it begins where this film is
      party.fresh = false;
    } catch (e) {
      p.tell(`That didn't work. ${(e as Error).message}`);
    } finally {
      making = null;
    }
  };
  p.endParty = () => {
    const led = party.role === 'host' && (p.ours()?.members.length || 0) > 1;
    leaveParty();
    sync.free();
    p.tell(led ? 'You stopped watching together' : 'You are watching on your own again');
    p.close();
  };
  p.handOver = () => {
    const next = nextHost();
    leaveParty({handover: true});
    sync.free();
    p.tell(next ? `You are watching on your own. ${next.name} leads now` : 'You are watching on your own again');
    p.close();
  };
};

export const useTogether = (p: Session) => {
  const sync = syncs.get(p)!;
  useEffect(() => {
    const offs = [
      // (nothing to move before the film has loaded: it lands on what they are doing by then; nor while
      // it is out of sight: it catches up when it is back)
      onPartyState(st => {
        const one = p.ours();
        if (!one || p.unseen()) return;
        if (p.loaded) sync.apply(st, true);
        else if (begun(one)) p.pendingLand = landing(one);
      }),
      onPartyUpdate(one => p.ours() && p.set({party: {...one}, waiting: one.waiting || []})),
      onPartyReact(({emoji, by}) => {
        if (!p.ours()) return;
        const key = Date.now() + Math.random();
        p.set({reactions: [...p.s.reactions.slice(-5), {key, emoji, by, left: 10 + Math.random() * 50}]});
        setTimeout(() => p.set({reactions: p.s.reactions.filter(x => x.key !== key)}), 2600);
      }),
      onPartyEnded(() => {
        sync.free();
        if (p.s.panel === 'together') p.set({panel: null});
      }),
      // the one who leads went on to another title: along
      onPartyItem(({item: next, party: one, moved}) => {
        if (!next || !p.ours() || (party.role === 'host' && !moved) || String(next.id) === fileOf(p)) return;
        if (sleepsAfter(p)) return p.leave();
        const go = () => {
          p.keepParty = true;
          const episode = next.showTitle && next.season != null;
          p.save();
          p.navigation.replace('Player', {
            id: String(next.id),
            title: episode ? `${next.showTitle} · S${next.season} E${next.episode}` : String(next.title || p.title),
            stream: String(next.id).startsWith('torrent|') ? (next as never) : undefined,
            party: one.code,
            sleepAt: p.s.sleep?.at || undefined,
          });
        };
        if (p.unseen()) p.follow = go;
        else go();
      }),
    ];
    return () => offs.forEach(off => off());
  }, [p, sync]);

  useEffect(() => {
    const code = p.partyCode;
    if (!code) return;
    if (party.current?.code === code) {
      p.set({party: party.current});
      if (begun(party.current)) p.pendingLand = landing(party.current);
      return backInParty();
    }
    let live = true;
    const join = async () => {
      try {
        const one = await joinParty(code);
        if (!live) return goOut(one); // (left before the answer)
        p.set({party: one});
        if (p.unseen()) return p.goAside(); // (it lands on them when it is seen again)
        p.tell(one.host && party.role !== 'host' ? `You are watching with ${one.host.name}` : 'You are watching together');
        if (p.loaded) sync.apply(landing(one), false);
        else p.pendingLand = landing(one);
      } catch (e) {
        if (live) p.tell(`Joining didn't work. ${socketOpen() ? (e as Error).message : "Can't reach Aurora"}`);
      }
    };
    join();
    return () => {
      live = false;
    };
  }, [p, sync]);

  // A TV that goes to another app or its own home screen stands aside too. (A phone: usePhoneShell.ts,
  // which knows a small window from an app put away.)
  useEffect(() => {
    if (PHONE) return;
    const sub = AppState.addEventListener('change', to => {
      p.away = to !== 'active';
      if (p.away) p.goAside();
      else p.catchUp();
    });
    return () => sub.remove();
  }, [p]);

  // The leader's tick: where its film really is, every three seconds while it moves. It is the line that
  // late ones land on, so never while this film waits or a seek is landing. A party that has not begun
  // begins with it (made from the title's page, or on to the next episode).
  useEffect(() => {
    let ticks = 0;
    const iv = setInterval(() => {
      const one = p.ours();
      const st = one?.state;
      if (st?.playing && ++ticks % 3) return; // (every second until it has begun)
      if (party.role !== 'host' || !st || p.s.paused || !p.s.uri || !p.loaded || p.partyStalled || party.aside || one?.waiting?.length) return;
      if (p.s.buffering || p.pendingSeek != null || startsIn(st, serverNow()) > 0) return;
      sendPartyState(true, p.time(), 'sync');
    }, 1000);
    return () => clearInterval(iv);
  }, [p]);

  // Each second: a stall while the others play is said, and its end; one who follows looks at the gap.
  useEffect(() => {
    let stalled = 0;
    let fixedAt = 0;
    let lookAt = Date.now() + SYNC.alignEveryMs;
    const iv = setInterval(() => {
      const st = p.ours()?.state;
      if (!st || !p.s.uri || p.gone) {
        p.partyStalled = false;
        return;
      }
      const now = Date.now();
      if (p.partyStalled) {
        if (!p.s.buffering) sync.ready();
        return;
      }
      const moving = st.playing && startsIn(st, serverNow()) === 0;
      if (!moving || p.s.paused || now < p.partyEcho) {
        stalled = 0;
        return;
      }
      stalled = p.s.buffering ? stalled + 1 : 0;
      if (stalled >= SYNC.stallTicks) {
        stalled = 0;
        sync.stall();
        return;
      }
      if (party.role === 'host' || p.s.buffering) return;
      const slow = p.s.onServer || p.isTorrent;
      const due = now >= lookAt;
      if (due) lookAt = now + SYNC.alignEveryMs;
      // (once theirs is over too, the last word of it goes on counting: no further than the film is long)
      if (decide(p.time() - Math.min(targetOf(st, serverNow()), p.dur || Infinity), {heavy: slow, sinceFixMs: now - fixedAt, due}).act === 'seek') {
        fixedAt = now;
        p.partyEcho = now + 4000; // let it land before looking again
        p.seekNow(targetOf(st, serverNow()) + (slow ? 0 : SYNC.seekLead), false);
      }
    }, SYNC.tickMs);
    return () => clearInterval(iv);
  }, [p]);

  // Leaving the player leaves the others, unless the next player goes on with them.
  useEffect(
    () => () => {
      sync.stop();
      const one = p.ours();
      if (one && !p.keepParty) goOut(one);
    },
    [p, sync],
  );
};
