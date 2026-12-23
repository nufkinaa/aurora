// What stands around a title: who is in it, what is like it, and the films it belongs with. Asked for once
// the page is at rest.
import {useEffect, useRef, useState} from 'react';
import {api, HeroItem, XrayPerson} from '../api';
import {entryItem, isImdbId} from '../franchiseRules';
import {whenSettled} from '../settle';
import {seriesWords, Title} from './data';

const REST_MS = 300;
const AHEAD_REST_MS = 900; // the page was made ahead, and nobody has opened it (yet)
const MOST_FACES = 24;

/** `id`: the series has a page of its own. `items`: the films around this one; `films`: every one, with it. */
export type Series = {title: string; name: string; items: HeroItem[]; films: HeroItem[]; id: string | null};
type Around = {people: XrayPerson[]; similar: HeroItem[]; series: Series | null; /** every one has answered */ done: boolean};
const NOTHING: Around = {people: [], similar: [], series: null, done: false};

// Up to eight films stand there whole; of more, the ones around this one.
const near = <T,>(list: T[], at: number) => (list.length <= 9 ? list : list.slice(Math.max(0, at - 1), at + 11)).filter(x => x !== list[at]);

async function seriesOf(t: Title, profileId: string): Promise<Series | null> {
  const {franchise: f} = await api.franchiseFor(t.imdbId!, t.isShow ? 'series' : 'movie', profileId);
  if (f) {
    const all = (await api.franchise(f.id, profileId)).entries || [];
    const main = all.filter(e => e.position);
    const list = f.position ? main : all;
    const at = list.findIndex(e => e.imdbId === t.imdbId);
    const title = f.position ? seriesWords(f.position, f.total, main[at - 1]?.title, main[at + 1]?.title) : f.line;
    return {id: f.id, name: f.name, title, items: near(list, at).map(entryItem), films: list.map(entryItem)};
  }
  if (t.isShow) return null;
  const {collection} = await api.collection(t.imdbId!);
  const films = (collection?.items || [])
    .filter(x => x.imdbId && x.year)
    .sort((a, b) => a.year! - b.year!)
    .map(x => ({...x, source: 'stream' as const, cover: x.cover || x.poster}));
  const at = films.findIndex(x => x.imdbId === t.imdbId);
  if (at < 0 || films.length < 2) return null;
  return {
    id: null,
    name: collection!.name.replace(/\s*Collection$/i, ''),
    title: seriesWords(at + 1, films.length, films[at - 1]?.title, films[at + 1]?.title),
    items: near(films, at),
    films,
  };
}

export function useAround(t: Title, ready: boolean, profileId: string, seen = true): Around {
  const [got, setGot] = useState(NOTHING);
  const {imdbId, isShow} = t;
  const about = `${profileId}|${isShow}|${imdbId}`;
  const asked = useRef('');
  useEffect(
    () => () => {
      asked.current = '';
    },
    [],
  );
  useEffect(() => {
    if (!ready || !isImdbId(imdbId) || asked.current === about) return;
    const type = isShow ? 'series' : 'movie';
    const add = (more: Partial<Around>) => asked.current === about && setGot(g => ({...g, ...more}));
    return whenSettled(() => {
      asked.current = about;
      const faces = api.xray({type, imdbId}).then(x => {
        // (whoever made it comes first: a film's director, a show's maker)
        const makers = (x.crew || []).filter(c => /^(director|creator)$/i.test(c.job || '')).map(c => ({...c, role: c.job}));
        const known = new Set<string>();
        add({people: [...makers, ...(x.cast || [])].filter(p => p.name && !known.has(p.name) && !!known.add(p.name)).slice(0, MOST_FACES)});
      }, () => {});
      const like = api.similar(type, imdbId, profileId).then(
        r => add({similar: (r.items || []).filter(m => m.imdbId && m.poster && m.imdbId !== imdbId).map(m => ({...m, source: 'stream' as const, cover: m.poster}))}),
        () => {},
      );
      const films = seriesOf(t, profileId).then(series => add({series}), () => {});
      Promise.all([faces, like, films]).then(() => add({done: true}));
    }, seen ? REST_MS : AHEAD_REST_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, about, seen]);
  return got;
}
