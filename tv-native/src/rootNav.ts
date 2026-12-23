// The navigator's root handle, for code that lives outside any screen (the
// overlays, the party client). Kept apart from navigation.tsx so importing it
// never pulls the screens in — Card imports overlay.ts, which imports this.
import {createNavigationContainerRef, StackActions} from '@react-navigation/native';
import type {RootStackParamList} from './navigation';
import {navReady} from './navLock';
import {party} from './party';
import {registerProfileCache} from './profileScope';

export const navRef = createNavigationContainerRef<RootStackParamList>();

// Who is signed in, for overlays (they render above the AppContext provider).
const who: {profileId: string | null; profileName: string | null} = {profileId: null, profileName: null};
export const setRootIdentity = (profileId: string | null, profileName: string | null) => {
  who.profileId = profileId;
  who.profileName = profileName;
};
registerProfileCache('rootNav', () => setRootIdentity(null, null));

// A film started from outside a screen (an invitation, a link, a notification) takes the place of the one
// that is on: two of them would both follow a watch party, and Back would start the first again.
export const openOver = (name: string, params?: object) => {
  if (!navRef.isReady()) return;
  const over = name === 'Player' && navRef.getCurrentRoute()?.name === 'Player';
  // (the party this device is watching in already, by its own link: back to its film)
  const code = (params as {party?: string} | undefined)?.party;
  if (name === 'Player' && code && code === party.current?.code && navRef.getRootState()?.routes.some(r => r.name === 'Player')) {
    if (!over) navRef.dispatch(StackActions.popTo('Player', undefined, {merge: true}));
    return;
  }
  navRef.dispatch(over ? StackActions.replace(name, params) : StackActions.push(name, params));
};
export const pushScreen = <R extends keyof RootStackParamList>(name: R, params: RootStackParamList[R]) => {
  if (navReady()) openOver(name as string, params as object);
};

// A navigation-shaped object for openItem() from outside a screen.
export const rootNav = () => ({
  profileId: who.profileId,
  profileName: who.profileName,
  nav: {
    isFocused: () => navRef.isReady(),
    push: openOver,
  } as never,
});

type Routes = {routes: {key?: string; state?: unknown}[]};
const holds = (s: Routes | undefined, key: string): boolean => !!s && s.routes.some(r => r.key === key || holds(r.state as Routes | undefined, key));
/** What lay over the page on screen when another one is opened out of it: put back once Back has come to that page. */
export const whenBackHere = (again: () => void) => {
  const here = navRef.isReady() ? navRef.getCurrentRoute()?.key : undefined;
  if (!here) return;
  let left = false;
  const off = navRef.addListener('state', () => {
    if (!holds(navRef.getRootState() as Routes | undefined, here)) return off();
    if (navRef.getCurrentRoute()?.key !== here) left = true;
    else if (left) {
      off();
      setTimeout(() => navRef.getCurrentRoute()?.key === here && again(), 320); // (after the page has slid away)
    }
  });
};

export const currentRouteName = () => (navRef.isReady() ? navRef.getCurrentRoute()?.name || '' : '');
