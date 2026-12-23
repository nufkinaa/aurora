// Recommending a title to people. Made for a household of sixty: who this person shares with most lately
// stands first, then who might love it (the server's guess), then everyone by name.
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {api, HouseholdPerson} from '../api';
import {householdChanged} from '../householdLive';
import {keepPickable, lately, ltr, pickerOrder, sendStatus, sendTitle, sendToast, titleKey, TitleLike, titleType, togglePick, toSend, typedNote, WORDS} from '../householdRecs';
import {rootNav} from '../rootNav';
import {showToast} from '../toast';
import {track} from '../usage';
import {FAILED} from './useTitle';

/** One line of the list: a heading, or somebody with the small line under their name. */
export type Entry = {key: string; head?: string; p?: HouseholdPerson; line?: string | null};
/** From this many people on the list has a search field. */
export const MANY = 9;
const MIGHT = 'Might love it';

export function shareRows(people: HouseholdPerson[], recent: ReadonlyMap<string, number>): Entry[] {
  const {near, might, rest} = pickerOrder(people, recent);
  const of = (key: string, head: string, list: HouseholdPerson[]): Entry[] => [
    ...(list.length && list.length < people.length ? [{key, head}] : []),
    ...list.map(p => ({key: p.id, p, line: p.line || (p.might !== undefined && list !== might ? MIGHT : null)})),
  ];
  return [...of('near', 'You and them', near), ...of('might', MIGHT, might), ...of('all', WORDS.everyone, rest)];
}

/** `close`: takes the panel down, once it is sent. */
export function useShare(title: TitleLike, imdbId: string | null | undefined, close: () => void) {
  const profileId = rootNav().profileId;
  const key = titleKey(title, imdbId);
  const [people, setPeople] = useState<HouseholdPerson[] | null>(null);
  const [recent, setRecent] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api.recommendPeople(profileId!, key!, titleType(title)).then(r => r.people || []), [key, profileId, title]);
  useEffect(() => {
    track('feat', {f: 'hhrec-open'});
    if (!profileId || !key) {
      setPeople([]);
      return setError("This title can't be recommended.");
    }
    let live = true;
    Promise.all([
      load(),
      Promise.all([api.household(profileId), api.householdSent(profileId)]).then(([got, sent]) => lately(got.items || [], sent.items || []), () => new Map<string, number>()),
    ]).then(
      ([list, at]) => {
        if (!live) return;
        setRecent(at);
        setPeople(list);
      },
      e => {
        if (!live) return;
        setPeople([]);
        setError(String(e?.message || "That didn't load. Try again."));
      },
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileId, key]);

  const rows = useMemo(() => shareRows(people || [], recent), [people, recent]);
  const toggle = useCallback((p: HouseholdPerson) => {
    setError('');
    setPicked(s => togglePick(s, p));
  }, []);
  const to = toSend(picked, people || []);

  const sending = useRef(false);
  const live = useRef(true);
  useEffect(() => () => void (live.current = false), []);
  const send = async () => {
    const t = sendTitle(title, imdbId);
    if (sending.current || !to.length || !profileId || !t) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const a = await api.recommend(profileId, {to, title: t as Record<string, unknown>, note});
      const said = sendToast(a);
      if (said) {
        track('feat', {f: 'hhrec-send'});
        if (live.current) close(); // (Back meanwhile: another panel may be up by now)
        showToast(ltr(said));
        return householdChanged();
      }
      // nothing went: say why, and read again who can still be picked
      setError(ltr(sendStatus(a)));
      const list = await load().catch(() => people || []);
      setPeople(list);
      setPicked(s => keepPickable(s, list));
    } catch (e) {
      setError(String((e as Error)?.message || FAILED));
    }
    sending.current = false;
    setBusy(false);
  };
  return {
    people,
    rows,
    picked,
    toggle,
    note,
    write: useCallback((v: string) => setNote(typedNote(v)), []),
    error,
    busy,
    send,
    /** The names of who it goes to. */
    names: (people || []).filter(p => to.includes(p.id)).map(p => p.name),
  };
}
