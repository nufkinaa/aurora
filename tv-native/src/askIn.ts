// Asking people in to watch together: one press on a face and they are asked. Who this person shares
// with most lately stands first. The first one asked starts the party.
import {useEffect, useMemo, useRef, useState} from 'react';
import {api, HouseholdPerson} from './api';
import {lately, pickerOrder, titleKey, TitleLike, titleType} from './householdRecs';
import {askMore, party} from './party';
import type {Session} from './playback/session';
import {track} from './usage';

type AskRow = {key: string; head?: string; p?: HouseholdPerson};

const askRows = (people: HouseholdPerson[], recent: ReadonlyMap<string, number>, here: string[]): AskRow[] => {
  const all = people.filter(p => !here.includes(p.id));
  const {near, rest} = pickerOrder(all.map(({might: _, ...p}) => p as HouseholdPerson), recent);
  const heads = near.length > 0 && rest.length > 0;
  return [
    ...(heads ? [{key: 'near', head: 'You and them'}] : []),
    ...near.map(p => ({key: p.id, p})),
    ...(heads ? [{key: 'all', head: 'Everyone'}] : []),
    ...rest.map(p => ({key: p.id, p})),
  ];
};

/** Who this person shares with, and when last: they stand first in every list of people. */
export const sharedLately = (profileId: string): Promise<ReadonlyMap<string, number>> =>
  Promise.all([api.household(profileId), api.householdSent(profileId)]).then(
    ([got, sent]) => lately(got.items || [], sent.items || []),
    () => new Map(),
  );

/** Who can be asked in to a title; `people` null: not read yet. */
export function useAskable(profileId: string, title: TitleLike, without: string[] = []) {
  const [people, setPeople] = useState<HouseholdPerson[] | null>(null);
  const [recent, setRecent] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [it] = useState(title);
  const [here] = useState(without);
  useEffect(() => {
    let live = true;
    Promise.all([
      api.askable(profileId, titleKey(it) || '', titleType(it)).then(r => r.people || []),
      sharedLately(profileId),
    ]).then(
      ([list, at]) => {
        if (!live) return;
        setRecent(at);
        setPeople(list);
      },
      () => live && setPeople([]),
    );
    return () => {
      live = false;
    };
  }, [profileId, it]);
  const rows = useMemo(() => askRows(people || [], recent, here), [people, recent, here]);
  return {people, rows};
}

export function useAskIn(p: Session) {
  const [asked, setAsked] = useState<ReadonlySet<string>>(() => new Set());
  // (as they were when the list was opened: nobody drops out of it under the finger)
  const [here] = useState(() => (party.current?.members || []).map(m => m.profileId).filter((x): x is string => !!x));
  const {people, rows} = useAskable(p.profileId, p.titleLike(), here);
  // (the first one asked starts the party; the next, pressed before it is there, comes into that one)
  const starting = useRef<Promise<void> | null>(null);
  const ask = async (who: HouseholdPerson) => {
    if (asked.has(who.id)) return;
    setAsked(s => new Set(s).add(who.id));
    track('feat', {f: 'party_ask'});
    while (starting.current) await starting.current;
    if (party.current) askMore([who.id]);
    else {
      starting.current = p.startParty([who.id]);
      await starting.current;
      starting.current = null;
    }
    if (!party.current) setAsked(s => new Set([...s].filter(x => x !== who.id)));
  };
  return {rows, loading: !people, asked, ask};
}
