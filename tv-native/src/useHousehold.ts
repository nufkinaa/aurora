// "From people you know": what others told you to watch, and what you sent. Read again on every return,
// because watching one, or "Not for me", takes it off.
import {useCallback, useEffect, useRef, useState} from 'react';
import {api, HeroItem, HouseholdPerson, HouseholdSentCard} from './api';
import {householdChanged, noteShown, onHouseholdChanged} from './householdLive';
import {WORDS} from './householdRecs';
import {track} from './usage';

export type Told = 'got' | 'sent';
export const TOLD_WORDS: {id: Told; label: string}[] = [
  {id: 'got', label: WORDS.tabForYou},
  {id: 'sent', label: WORDS.tabSent},
];
export const TOLD_NOTHING = {
  got: {message: 'Nothing here yet', detail: 'When someone tells you to watch something, it waits for you here.'},
  sent: {message: 'You have not sent anything yet', detail: 'When you love something, send it to someone from its page.'},
};
const BECAME: Record<string, string> = {
  sent: 'has not looked yet',
  seen: 'has looked at it',
  added: 'has it in their list',
  watching: 'is watching it',
  watched: 'has watched it',
};
export const became = (p: {status: string; loved?: boolean}): string => (p.loved ? 'loved it' : BECAME[p.status] || BECAME.sent);

/** `live`: somebody looks at it. */
export function useHousehold(profileId: string, live: boolean, first?: string | null) {
  const [page, setPage] = useState<Told>(first === 'sent' ? 'sent' : 'got');
  const [lists, setLists] = useState<{got?: HeroItem[]; sent?: HouseholdSentCard[]}>({});
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);
  const again = useCallback(() => setAsked(n => n + 1), []);

  useEffect(() => track('feat', {f: 'hhrec-all'}), [profileId]);
  // Opening the page of what was told to you counts as having seen them all (not the one of what you sent).
  useEffect(() => {
    if (page === 'got') api.householdSeen(profileId).then(r => r?.n && householdChanged(), () => {});
  }, [profileId, page]);
  useEffect(() => onHouseholdChanged(again), [again]);
  useEffect(() => {
    if (!live) return;
    let on = true;
    setFailed(false);
    const got = page === 'got' ? api.household(profileId).then(r => (noteShown(r.items as never), {got: r.items || []})) : api.householdSent(profileId).then(r => ({sent: r.items || []}));
    got.then(
      l => on && setLists(was => ({...was, ...l})),
      () => on && setFailed(true),
    );
    return () => {
      on = false;
    };
  }, [profileId, live, page, asked]);

  const [faces, setFaces] = useState<Map<string, HouseholdPerson>>(new Map());
  const whose = useRef(''); // (a read that was lost is asked again, with the list)
  useEffect(() => {
    if (whose.current === profileId) return;
    whose.current = profileId;
    api.recommendPeople(profileId, '', 'movie').then(
      r => whose.current === profileId && setFaces(new Map(r.people.map(p => [p.id, p]))),
      () => whose.current === profileId && (whose.current = ''),
    );
  }, [profileId, asked]);
  return {page, setPage, ...lists, list: lists[page] as (HeroItem | HouseholdSentCard)[] | undefined, failed, again, faces};
}
