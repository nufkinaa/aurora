// "Choose together" on the TV: the room and what this box does in it. The room is made the moment the page
// opens (or joined, with a code), with this TV as its screen. followGroup keeps it live, and every action's
// own answer is taken at once, so the page never waits for the next poll to show what was just pressed.
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {GroupCard, GroupOptions, GroupSession, GroupSettings, GroupVerdict, tidyCode} from './groupPick';
import {followGroup, GroupFollow, groupApi} from './groupPickApi';
import {autoStart, chosenKey, LocalVotes, roomStep, settleLocal, undoTarget, withMine} from './groupPickTv';
import {showToast} from './toast';

const FIRST: GroupSettings = {kind: 'movie', mood: 'any', length: 'any', limitSec: 180};
export const wrongOf = (e: unknown): string => {
  const m = (e as {message?: string})?.message;
  return m && !/^\d{3} \//.test(m) && m !== 'Cannot reach server' ? m : "That didn't work. Try again.";
};
const statusOf = (e: unknown) => (e as {status?: number})?.status;

/** `onStart`: this title starts on this TV now (once per chosen title, whoever pressed Play). */
export function useGroup(linked: string | undefined, onStart: (card: GroupCard) => void) {
  const [options, setOptions] = useState<GroupOptions | null>(null);
  const [raw, setRaw] = useState<GroupSession | null>(null);
  const [lost, setLost] = useState<string | null>(null);
  const [failed, setFailed] = useState<null | 'closed' | 'reach'>(null);
  const [local, setLocal] = useState<LocalVotes>({});
  const [busy, setBusy] = useState<string | null>(null);
  const follow = useRef<GroupFollow | null>(null);
  const code = useRef<string | null>(null);
  const history = useRef<string[]>([]);
  const gone = useRef(false);

  // ---------- being in a room
  const enter = useCallback((s: GroupSession) => {
    follow.current?.stop();
    code.current = s.code;
    setLost(null);
    setLocal({});
    setRaw(s);
    const f = followGroup(s.code, setRaw, why => setLost(why.status === 404 ? '' : why.message));
    follow.current = f;
    f.take(s);
  }, []);
  const begin = useCallback(
    async (join?: string) => {
      setFailed(null);
      groupApi.options().then(o => !gone.current && setOptions(o), () => {});
      try {
        const {session} = await (join ? groupApi.join(join, 'screen') : groupApi.create(FIRST, 'screen'));
        // (left before it was there)
        if (gone.current) groupApi.leave(session.code).catch(() => {});
        else enter(session);
      } catch (e) {
        if (!gone.current) setFailed(join && statusOf(e) ? 'closed' : 'reach');
      }
    },
    [enter],
  );
  useEffect(() => {
    gone.current = false;
    begin(linked ? tidyCode(linked) : undefined);
    return () => {
      gone.current = true;
      follow.current?.stop();
    };
  }, [begin, linked]);
  /** Into somebody else's room, out of this one. Answers with what is wrong. */
  const join = useCallback(
    async (theirs: string): Promise<string | null> => {
      try {
        const {session} = await groupApi.join(theirs, 'screen');
        const mine = code.current;
        if (mine && mine !== session.code) groupApi.leave(mine).catch(() => {});
        enter(session);
        return null;
      } catch (e) {
        return statusOf(e) === 404 ? 'Nobody has that code now. Look at their screen again.' : wrongOf(e);
      }
    },
    [enter],
  );
  const leave = useCallback((all: boolean) => {
    follow.current?.stop();
    const c = code.current;
    if (c) (all ? groupApi.end(c) : groupApi.leave(c)).catch(() => {});
  }, []);

  // ---------- doing something
  const busyNow = useRef(false);
  const run = useCallback(async (what: string, fn: (code: string) => Promise<{session: GroupSession}>): Promise<boolean> => {
    if (busyNow.current || !code.current) return false;
    busyNow.current = true;
    setBusy(what);
    try {
      follow.current?.take((await fn(code.current)).session);
      return true;
    } catch (e) {
      showToast(wrongOf(e));
      follow.current?.refresh();
      return false;
    } finally {
      busyNow.current = false;
      setBusy(null);
    }
  }, []);

  // ---------- the answers of this box
  const round = raw ? `${raw.code}:${raw.round}` : '';
  useEffect(() => {
    history.current = [];
  }, [round]);
  useEffect(() => {
    if (raw) setLocal(l => (Object.keys(l).length ? settleLocal(raw, l) : l));
  }, [raw]);
  const session = useMemo(() => (raw ? withMine(raw, local) : null), [raw, local]);
  const now = useRef(session);
  now.current = session;
  const send = useCallback((key: string, verdict: GroupVerdict | null) => {
    setLocal(l => ({...l, [key]: verdict}));
    groupApi.vote(code.current!, key, verdict).then(
      () => follow.current?.refresh(),
      e => {
        setLocal(l => {
          const n = {...l};
          delete n[key];
          return n;
        });
        history.current = history.current.filter(k => k !== key);
        showToast(wrongOf(e));
      },
    );
  }, []);
  const vote = useCallback(
    (card: GroupCard, verdict: GroupVerdict) => {
      history.current.push(card.key);
      send(card.key, verdict);
    },
    [send],
  );
  /** Takes the last answer back; false when there is none. */
  const undo = useCallback((): boolean => {
    const last = undoTarget(history.current, now.current?.mine || {});
    history.current = last.history;
    if (last.key) send(last.key, null);
    return !!last.key;
  }, [send]);

  // ---------- Play
  const pressed = useRef<string | null>(null);
  const started = useRef<string | null>(null);
  useEffect(() => {
    const card = raw && autoStart(raw, pressed.current, started.current);
    if (!card) return;
    started.current = chosenKey(raw);
    onStart(card);
  }, [raw, onStart]);
  const play = useCallback(
    (key: string) => {
      pressed.current = key;
      run('play', c => groupApi.choose(c, key));
    },
    [run],
  );

  return {
    session,
    step: roomStep(session, lost),
    options,
    failed,
    closedBecause: lost || session?.ended?.reason || '',
    busy,
    begin,
    join,
    leave,
    run,
    vote,
    undo,
    canUndo: history.current.length > 0,
    play,
    pressedHere: () => pressed.current,
    refresh: () => follow.current?.refresh(),
    receivedAt: () => follow.current?.receivedAt() ?? Date.now(),
  };
}
