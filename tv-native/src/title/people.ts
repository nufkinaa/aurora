// Who is in a title, and one of them: what the panels show of the server's answers.
import {useCallback, useEffect, useState} from 'react';
import {api, HeroItem, PersonCredit, PersonData, XrayData, XrayPerson, XrayQuery} from '../api';

const MAX_CAST = 18;
const MAX_MAKERS = 8;
const AGAIN_MS = 2600;

const listOf = (v?: string | string[] | null) => (Array.isArray(v) ? v : v ? String(v).split(/,\s*/) : []);
/** Those who made it, one line each with all they did; an episode's own first. */
export function makersOf(d: XrayData): XrayPerson[] {
  const out: XrayPerson[] = [];
  const add = (p: XrayPerson, job?: string | null) => {
    if (!p.name) return;
    let m = out.find(x => x.name === p.name);
    if (!m) out.push((m = {name: p.name, role: null, photo: null, id: null}));
    if (job && !(m.role || '').split(', ').includes(job)) m.role = m.role ? `${m.role}, ${job}` : job;
    m.photo = m.photo || p.photo;
    m.id = m.id || p.id;
  };
  for (const name of listOf(d.episode?.directors)) add({name}, 'Director');
  for (const name of listOf(d.episode?.writers)) add({name}, 'Writer');
  for (const c of d.crew || []) add(c, c.job || c.role);
  return out;
}

/** The people of what is playing, in groups; `nobody`: none is known. */
export function useWhoIsIn(query: XrayQuery) {
  const [data, setData] = useState<XrayData | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let on = true;
    api.xray(query).then(
      d => on && (d.error ? setFailed(true) : setData(d)),
      () => on && setFailed(true),
    );
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const guests = data?.episode?.guests || [];
  const cast = data?.anthology && guests.length ? [] : (data?.cast || []).slice(0, MAX_CAST);
  const makers = data ? makersOf(data).slice(0, MAX_MAKERS) : [];
  const groups = [
    {title: data?.anthology ? null : 'In this episode', people: guests},
    {title: guests.length ? 'In the show' : null, people: cast},
    {title: 'Made by', people: makers},
  ].filter(g => g.people.length);
  return {data, groups, waiting: !data && !failed, nobody: failed || (!!data && !groups.length)};
}

export type Who = {who: XrayPerson; of?: string | null; type?: 'movie' | 'series' | null};
/** One person. Some of their titles may still be looked up: those come a moment later, after the rest. */
export function usePerson({who, of, type}: Who, profileId: string | null) {
  const [data, setData] = useState<PersonData | null>(null);
  // nobody knows them, or the server did not answer
  const [failed, setFailed] = useState<'unknown' | 'away' | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let on = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const ask = (last: boolean) =>
      api.person(who.id || `name:${who.name}`, {of, type, profile: profileId}).then(
        d => {
          if (!on) return;
          if (d.error) return setFailed('unknown');
          setData(d);
          if (d.partial && !last) again = setTimeout(() => ask(true), AGAIN_MS);
        },
        (e: Error & {status?: number}) => on && !last && setFailed(e.status === 404 || e.status === 503 ? 'unknown' : 'away'),
      );
    ask(false);
    return () => {
      on = false;
      clearTimeout(again);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tries]);
  const retry = useCallback(() => {
    setFailed(null);
    setTries(n => n + 1);
  }, []);
  return {data, failed, retry};
}

const yearIn = (iso?: string | null) => (iso && /^\d{4}/.test(iso) ? iso.slice(0, 4) : null);
/** "Born 1970", "1920 to 1993" */
export const lifeOf = (d: PersonData | null): string | null => {
  const born = yearIn(d?.born);
  const died = yearIn(d?.died);
  return born ? (died ? `${born} to ${died}` : `Born ${born}`) : null;
};
/** What they did in it: the part, or the work. */
const DID: Record<string, string> = {directing: 'Directed', creating: 'Created', writing: 'Wrote', producing: 'Produced', music: 'Scored', camera: 'Filmed', editing: 'Edited'};
export const didOf = (c: PersonCredit): string | undefined => (c.dept === 'acting' ? c.role : DID[c.dept]);
/** One of their titles as a card. */
export const creditItem = (c: PersonCredit): HeroItem => ({
  id: c.inLibrary || c.imdbId,
  inLibrary: c.inLibrary || undefined,
  source: c.inLibrary ? 'downloaded' : 'stream',
  imdbId: c.imdbId,
  type: c.type === 'show' ? 'show' : 'movie',
  title: c.title,
  year: c.year ?? undefined,
  cover: c.poster,
  poster: c.poster,
  genres: c.genres,
  rating: c.rating,
});
