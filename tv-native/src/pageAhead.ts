// The page OK would open, made while the focus rests on what opens it: a section's name in the menu, a
// title's card. OK then only puts it on the screen. One at a time, and gone again when the menu closes
// without it, a film starts, or it has waited too long to still be true. (The page is mounted, not
// focused: what it does for somebody who looks at it waits until it comes on, useSeen.ts; and
// its first card or button takes the focus then.)
import {AppState} from 'react-native';
import type {HeroItem} from './api';
import type {NavSection} from './navSection';
import type {RootStackParamList} from './navigation';
import {registerProfileCache} from './profileScope';
import {onLibraryNews} from './realtime';
import {navRef} from './rootNav';

const PAGES: Partial<Record<NavSection, {name: keyof RootStackParamList; params?: object}>> = {
  movies: {name: 'Browse', params: {kind: 'movie'}},
  shows: {name: 'Browse', params: {kind: 'show'}},
  list: {name: 'MyList'},
  ai: {name: 'Pick'},
};
type Route = {key: string; name: string; params?: object};
type State = {routes: Route[]; index: number; preloadedRoutes?: Route[]};

/** What tells two pages of one name apart: Movies made ahead is not what a press on Shows opens. */
export const browseId = ({params}: {params?: {kind?: string}}) => params?.kind;

/** A title's page made ahead is only for the press on that card (titleParams): any other opens one of its own,
 *  also of a title that has a page further back. */
export const titleId = ({params}: {params?: {ahead?: number}}) => (params?.ahead ? `ahead-${params.ahead}` : undefined);

const TRUE_FOR_MS = 3 * 60000;
const same = (r: Route, name: string, params?: object) => r.name === name && browseId(r) === browseId({params});
let made = 0;
let old: ReturnType<typeof setTimeout> | null = null;
const keep = (next: Route[]) => {
  if (old) clearTimeout(old);
  old = next.length ? setTimeout(dropPageAhead, TRUE_FOR_MS) : null;
  navRef.dispatch(state => ({type: 'RESET', payload: {...state, preloadedRoutes: next}, target: state.key}) as never);
};
const now = () => (navRef.isReady() ? (navRef.getRootState() as unknown as State | undefined) : undefined);

export const pageAhead = (section: string) => {
  const page = PAGES[section as NavSection];
  const state = now();
  if (!page || !state?.preloadedRoutes) return;
  const {name, params} = page;
  if (same(state.routes[state.index], name, params) || state.preloadedRoutes.some(r => same(r, name, params))) return;
  keep([{key: `${name}-ahead-${++made}`, name, params}]);
};

const sameItem = (a: HeroItem, b: HeroItem) => a === b || (!!a.id && a.id === b.id && a.type === b.type && a.source === b.source);
type Title = {item: HeroItem; ahead: number};
const madeFor = (item: HeroItem) => (now()?.preloadedRoutes || []).map(r => (r.name === 'Detail' ? (r.params as Title) : null)).find(p => p && sameItem(p.item, item)) || null;

/** The title's page, for a card whose press opens it. */
export const titleAhead = (item: HeroItem) => {
  if (!now()?.preloadedRoutes || madeFor(item)) return;
  const ahead = ++made;
  keep([{key: `Detail-ahead-${ahead}`, name: 'Detail', params: {item, ahead} as Title}]);
};
/** What a press on it opens its page with: the one made, if there is one. */
export const titleParams = (item: HeroItem): {item: HeroItem; ahead?: number} => {
  const p = madeFor(item);
  return p ? {item, ahead: p.ahead} : {item};
};

export function dropPageAhead() {
  if (old) clearTimeout(old);
  old = null;
  if (now()?.preloadedRoutes?.length) keep([]);
}
// (a title's page says how far THIS person is)
registerProfileCache('pageAhead', dropPageAhead);
// (and what is on the server: it listens to nothing until it is on the screen)
onLibraryNews(dropPageAhead);
// (a TV that slept: the timer stood still with it, and the page is one of yesterday)
AppState.addEventListener('change', s => s === 'active' && dropPageAhead());
