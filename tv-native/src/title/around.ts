// What stands around a title: who is in it, what is like it, and the films it belongs with.
import {useEffect, useReducer, useRef} from 'react';
import {api, HeroItem, XrayData, XrayPerson} from '../api';
import {entryItem, isImdbId} from '../franchiseRules';
import {whenSettled} from '../settle';
import {useSeen} from '../useSeen';
import {seriesWords, Title} from './data';

const REST_MS = 300; // a page made ahead that nobody has opened (yet)
const MOST_FACES = 24;

/** `id`: the series has a page of its own. `items`: the films around this one; `films`: every one, with it. */
export type Series = {title: string; name: string; items: HeroItem[]; films: HeroItem[]; id: string | null};
type Around = {people: XrayPerson[]; similar: HeroItem[]; series: Series | null};
const NOTHING: Around = {people: [], similar: [], series: null};

// Up to eight films stand there whole; of more, the ones around this one.
const near = <T,>(list: T[], at: number) => (list.length <= 9 ? list : list.slice(Math.max(0, at - 1), at + 11)).filter(x => x !== list[at]);

/** Whoever made it comes first: a film's director, a show's maker. */
export function peopleOf(x: XrayData): XrayPerson[] {
  const makers = (x.crew || []).filter(c => /^(director|creator)$/i.test(c.job || '')).map(c => ({...c, role: c.job}));
  const known = new Set<string>();
  return [...makers, ...(x.cast || [])].filter(p => p.name && !known.has(p.name) && !!known.add(p.name)).slice(0, MOST_FACES);
}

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

/** `show`: the page has room for them. Whoever opens it has them asked for at once, beside the page's own
 *  questions; what comes before there is room waits, and draws nothing. `live`: looked at, and the server
 *  answers: what did not come is asked for again then. */
export function useAround(t: Title, show: boolean, profileId: string, live: boolean): Around {
  const seen = useSeen(live);
  const {imdbId, isShow} = t;
  const about = `${profileId}|${isShow}|${imdbId}`;
  const got = useRef<Around & {about?: string; lost?: boolean}>(NOTHING);
  const room = useRef(show);
  room.current = show;
  const [, draw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const was = got.current;
    if (!isImdbId(imdbId) || !(seen || show) || (was.about === about && !(was.lost && live))) return;
    const type = isShow ? 'series' : 'movie';
    const ask = () => {
      const mine = {...(was.about === about ? was : NOTHING), about, lost: false};
      got.current = mine;
      const add = (more: Partial<Around>) => {
        Object.assign(mine, more);
        if (room.current && got.current === mine) draw();
      };
      const lost = () => {
        mine.lost = true;
      };
      api.xray({type, imdbId}).then(x => {
        add({people: peopleOf(x)});
      }, lost);
      api.similar(type, imdbId, profileId).then(
        r => add({similar: (r.items || []).filter(m => m.imdbId && m.poster && m.imdbId !== imdbId).map(m => ({...m, source: 'stream' as const, cover: m.poster}))}),
        lost,
      );
      seriesOf(t, profileId).then(series => add({series}), lost);
    };
    if (!seen) return whenSettled(ask, REST_MS);
    ask();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [about, seen, show, live]);
  return show && got.current.about === about ? got.current : NOTHING;
}
