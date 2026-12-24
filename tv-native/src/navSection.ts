// Where each nav section goes, in one place, so the nav behaves the same on
// every screen. Also holds the profile lookup the rail's avatar needs.
import {useEffect, useState} from 'react';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {api, Profile} from './api';
import {registerProfileCache} from './profileScope';
import {loadNewSeen, saveNewSeen} from './storage';
import {APP_VERSION} from './update';
import type {IconName} from './components/Icon';
import {canNavigate} from './navLock';
import type {RootStackParamList} from './navigation';

export type NavSection =
  | 'home'
  | 'movies'
  | 'shows'
  | 'list'
  | 'new'
  | 'ai'
  | 'calendar'
  | 'search'
  | 'settings';

// The website's order. Settings and the profile stand at the foot.
export const NAV_SECTIONS: {key: NavSection; label: string; icon: IconName; foot?: boolean}[] = [
  {key: 'home', label: 'Home', icon: 'home'},
  {key: 'search', label: 'Search', icon: 'find'},
  {key: 'movies', label: 'Movies', icon: 'reel'},
  {key: 'shows', label: 'Shows', icon: 'tv'},
  {key: 'list', label: 'My List', icon: 'list'},
  {key: 'ai', label: 'Help me choose', icon: 'sparkle'},
  {key: 'settings', label: 'Settings', icon: 'sliders', foot: true},
];

// The "New" dot: on until this release's page has been opened on this TV.
let newSeen: string | null | undefined; // undefined = not read yet
const newSubs = new Set<(unseen: boolean) => void>();
const newVersion = () => APP_VERSION;
const unseen = () => newSeen !== undefined && newSeen !== newVersion();
export const useNewUnseen = () => {
  const [v, setV] = useState(unseen());
  useEffect(() => {
    newSubs.add(setV);
    if (newSeen === undefined) {
      loadNewSeen().then(s => {
        newSeen = s || null;
        for (const fn of newSubs) fn(unseen());
      });
    }
    return () => {
      newSubs.delete(setV);
    };
  }, []);
  return v;
};
export const markNewSeen = (_version: string) => {
  newSeen = newVersion();
  saveNewSeen(newSeen);
  for (const fn of newSubs) fn(false);
};

type Nav<R extends keyof RootStackParamList> = NativeStackNavigationProp<
  RootStackParamList,
  R
>;

// The screen each section lives on, to tell "I am on it" from "it is lit".
const SCREEN_FOR: Record<NavSection, keyof RootStackParamList> = {
  home: 'Home',
  movies: 'Browse',
  shows: 'Browse',
  list: 'MyList',
  new: 'WhatsNew',
  search: 'Search',
  settings: 'Settings',
  ai: 'Pick',
  calendar: 'Calendar',
};
const onSectionScreen = <R extends keyof RootStackParamList>(nav: Nav<R>, section: NavSection) => {
  try {
    const st = nav.getState();
    const r = st.routes[st.index];
    if (!r || r.name !== SCREEN_FOR[section]) return false;
    if (section === 'movies' || section === 'shows') {
      const kind = (r.params as {kind?: string} | undefined)?.kind;
      return kind === (section === 'movies' ? 'movie' : 'show');
    }
    return true;
  } catch {
    return false;
  }
};

/** False: nothing was opened (it is there already, or the last page was opened a moment ago). */
export const goSection = <R extends keyof RootStackParamList>(
  nav: Nav<R>,
  _current: NavSection, // the lit item — kept for the callers, no longer the test
  section: NavSection,
): boolean => {
  // Pressing the section you're already on should do nothing rather than stack a
  // second copy of the same screen behind you. "Already on" is decided by the
  // ROUTE, not by the rail's highlight: a film's Detail page lights Movies up
  // as its section (and Downloads lights Settings), and with `current`
  // alone a press on that lit item did nothing at all — the rail just closed
  // (Mi TV, 2026-10-06). From a title page, Movies must still take you there.
  if (onSectionScreen(nav, section) || !canNavigate(nav as never)) return false;
  // THE RAIL SWITCHES SECTIONS, IT DOES NOT DESCEND INTO THEM. Every case below
  // used to `push`, so Movies -> Shows -> My List -> Movies left four screens
  // stacked on top of Home, all of them still mounted, and Back walked backwards
  // through your own browsing history one section at a time. On the site the nav
  // is a flat switch: whatever you pick REPLACES what you were looking at.
  //
  // popToTop first, then push, so the stack is never deeper than Home + section
  // and Back from any section lands on Home.
  if (section !== 'home') nav.popToTop();
  switch (section) {
    // Home is the stack root, so popping to it IS navigating to it.
    case 'home':
      nav.popToTop();
      break;
    case 'movies':
      nav.push('Browse', {kind: 'movie'});
      break;
    case 'shows':
      nav.push('Browse', {kind: 'show'});
      break;
    case 'list':
      nav.push('MyList');
      break;
    case 'search':
      nav.push('Search');
      break;
    case 'new':
      nav.push('WhatsNew');
      break;
    case 'ai':
      nav.push('Pick');
      break;
    case 'calendar':
      nav.push('Calendar');
      break;
    case 'settings':
      nav.push('Settings');
      break;
  }
  return true;
};

// The active profile's record, for the header avatar. Cached at module scope so
// moving between screens doesn't refetch it on every mount — the header is on
// every screen now, and this would otherwise be a request per navigation.
const cache = new Map<string, Profile | null>();
const cacheAt = new Map<string, number>();
const loading = new Map<string, Promise<Profile | null>>();
// A profile is left: its record (and the remembered picks in it) is read
// again by whoever comes next (profileScope.ts).
registerProfileCache('navSection', () => {
  cache.clear();
  cacheAt.clear();
  loading.clear();
});

// The same record for code that is not a component — the player's remembered
// languages, the Follow button. Answers from the cache while it is younger
// than `maxAgeMs`, else asks the server (one request however many callers),
// and falls back to the stale copy when the server does not answer: something
// the site changed an hour ago is worth a request, but never a failure.
/** A record this young is the one a session that begins now wants too. */
export const JUST_READ_MS = 5000;
export const loadMe = (profileId: string, maxAgeMs = Infinity): Promise<Profile | null> => {
  const at = cacheAt.get(profileId) || 0;
  if (cache.has(profileId) && Date.now() - at < maxAgeMs) return Promise.resolve(cache.get(profileId) ?? null);
  const busy = loading.get(profileId);
  if (busy) return busy;
  const p = api
    .profiles()
    .then(list => {
      const found = list.find(x => x.id === profileId) || null;
      cache.set(profileId, found);
      cacheAt.set(profileId, Date.now());
      meSubs.forEach(f => f(profileId));
      return found;
    })
    .catch(() => cache.get(profileId) ?? null)
    .finally(() => loading.delete(profileId));
  loading.set(profileId, p);
  return p;
};
/** What is known right now, without asking. */
export const peekMe = (profileId: string): Profile | null => cache.get(profileId) ?? null;
/** This device changed the profile (a follow, a remembered language): the
 *  cached record follows at once, so the next reader agrees with the server. */
// Who shows the record (useMe): told when this device changes it, so a new
// photo or name is in the top bar at once, not on the next visit.
const meSubs = new Set<(profileId: string) => void>();
export const patchMe = (profileId: string, patch: Partial<Profile>) => {
  const cur = cache.get(profileId);
  // (a record read again mostly says what was known: nothing is drawn again for that. A whole one also counts where
  // none could be read before.)
  const known = cur ? (Object.keys(patch) as (keyof Profile)[]).every(k => cur[k] === patch[k] || JSON.stringify(cur[k]) === JSON.stringify(patch[k])) : !patch.id;
  if (known) return;
  cache.set(profileId, {...cur, ...patch} as Profile);
  meSubs.forEach(f => f(profileId));
};

// ---- what the viewer last picked in the player, on the PROFILE ----
// The site's profilePick / rememberPick (public/js/screens/player.js): the
// dub's language and the subtitle choice ride the profile to every device.
type PickKey = 'audioLang' | 'subPick';
export const profilePick = (profileId: string, key: PickKey): string | null => {
  const v = cache.get(profileId)?.prefs?.[key];
  return typeof v === 'string' && v ? v : null;
};
// What the server will store (profiles.js update): a short plain string.
const PICK_OK = /^[\w .()\-֐-׿]{1,40}$/; // same pattern as the server's (escapes, not literal range bounds)
export const rememberPick = (profileId: string, key: PickKey, value: string | null) => {
  // A value the server would refuse is sent as "nothing remembered" — else the
  // refusal is silent and the profile keeps saying whatever it said before.
  const v = value && PICK_OK.test(value) ? value : null;
  const cur = cache.get(profileId);
  if (cur) {
    const prefs = {...(cur.prefs || {})};
    if (v == null) delete prefs[key];
    else prefs[key] = v;
    cache.set(profileId, {...cur, prefs});
  }
  api
    .updateProfile(profileId, {prefs: {[key]: v}})
    .then(() => console.log('[prefs] profile remembers', key, '=', v))
    .catch(() => {});
};

export const useMe = (profileId: string): Profile | null => {
  const [me, setMe] = useState<Profile | null>(cache.get(profileId) ?? null);
  useEffect(() => {
    if (cache.has(profileId)) {
      setMe(cache.get(profileId) ?? null);
      return;
    }
    let live = true;
    // A missing avatar is not worth surfacing; the header falls back to a
    // popcorn and the name "Profile". (loadMe never rejects.)
    loadMe(profileId).then(found => {
      if (live && found) setMe(found);
    });
    return () => {
      live = false;
    };
  }, [profileId]);
  useEffect(() => {
    const f = (id: string) => id === profileId && cache.has(profileId) && setMe(cache.get(profileId) ?? null);
    meSubs.add(f);
    return () => {
      meSubs.delete(f);
    };
  }, [profileId]);
  return me;
};
