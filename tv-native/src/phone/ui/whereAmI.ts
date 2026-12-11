// Which word of the tab bar is lit on a pushed page. The bar says where you
// are: a title page opened from Movies keeps Movies lit; a place that has no
// tab and is reached through More - the Calendar, Settings, My downloads, Your
// TVs… - lights More, as the website's bar does (its More is lit on #/calendar,
// #/settings and the rest). Before 2026-12-11 the bar kept the last TAB lit on
// those pages ("Search" lit over the Calendar).
// PURE rule + a one-value store the navigator feeds (navigation.tsx).
import {useSyncExternalStore} from 'react';

/** The places with no tab of their own (moreItems.ts, the profile menu). */
export const MORE_PLACES: ReadonlySet<string> = new Set([
  'Calendar',
  'WhatsNew',
  'Downloads',
  'Household',
  'Wrapped',
  'Taste',
  'TasteList',
  'Pick',
  'GroupPick',
  'Settings',
  'EditProfile',
  'PairTv',
  'Remote',
]);

/** `routes`: the stack's route names, the tabs' screen first. True when the FIRST page pushed over
 *  the tabs is one of More's places - what was opened from it (a title's page from the Calendar,
 *  Edit profile from Settings) is still under More. */
export const isUnderMore = (routes: readonly string[] | null | undefined): boolean => !!routes && routes.length > 1 && MORE_PLACES.has(routes[1]);

let under = false;
const subs = new Set<() => void>();
export const setUnderMore = (routes: readonly string[] | null | undefined) => {
  const v = isUnderMore(routes);
  if (v === under) return;
  under = v;
  subs.forEach(f => f());
};
export const useUnderMore = () =>
  useSyncExternalStore(
    f => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => under,
  );
