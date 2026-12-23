// A section's page, made while the menu's focus rests on its name: OK then only puts it on the screen.
// One at a time, and gone again when the menu closes without it. (The page itself knows no difference:
// it is mounted, not focused, and its first card takes the focus when it comes on.)
import type {NavSection} from './navSection';
import type {RootStackParamList} from './navigation';
import {navRef} from './rootNav';

const PAGES: Partial<Record<NavSection, {name: keyof RootStackParamList; params?: object}>> = {
  movies: {name: 'Browse', params: {kind: 'movie'}},
  shows: {name: 'Browse', params: {kind: 'show'}},
  list: {name: 'MyList'},
};
type Route = {key: string; name: string; params?: object};
type State = {routes: Route[]; index: number; preloadedRoutes?: Route[]};

/** What tells two pages of one name apart: Movies made ahead is not what a press on Shows opens. */
export const browseId = ({params}: {params?: {kind?: string}}) => params?.kind;

const same = (r: Route, name: string, params?: object) => r.name === name && browseId(r) === browseId({params});
let made = 0;
const keep = (next: Route[]) => navRef.dispatch(state => ({type: 'RESET', payload: {...state, preloadedRoutes: next}, target: state.key}) as never);
const now = () => (navRef.isReady() ? (navRef.getRootState() as unknown as State | undefined) : undefined);

export const pageAhead = (section: string) => {
  const page = PAGES[section as NavSection];
  const state = now();
  if (!page || !state?.preloadedRoutes) return;
  const {name, params} = page;
  if (same(state.routes[state.index], name, params) || state.preloadedRoutes.some(r => same(r, name, params))) return;
  keep([{key: `${name}-ahead-${++made}`, name, params}]);
};

export const dropPageAhead = () => {
  if (now()?.preloadedRoutes?.length) keep([]);
};
