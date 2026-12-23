// Guards against phantom/duplicate navigations from a laggy remote. Two layers:
//
// 1. canNavigate(navigation): the screen must still be FOCUSED. Once a push
//    lands, the old screen fails this check, so a late/queued OK press that
//    fires on it (remote lag, key delivered twice) can never stack a duplicate
//    screen — that was the "Back goes back into the page I just left" bug.
// 2. A short global time gate for double-presses landing on the SAME still-
//    focused screen within one JS flush (where isFocused() is still true).
//    Kept short: a long window eats fast *intentional* presses and reads as lag.
let lastNav = 0;
/** When the last navigation was let through (routeTiming.ts times screens from it). */
export const lastNavAt = () => lastNav;

const GATE_MS = 350;
/** How long until a navigation is let through again. */
export const navWait = () => Math.max(0, lastNav + GATE_MS - Date.now());

export const navReady = (): boolean => {
  const now = Date.now();
  if (now - lastNav < GATE_MS) return false;
  lastNav = now;
  return true;
};

type FocusAware = {isFocused: () => boolean};

/** Back, on a button of the page. The router takes off the page on top, whoever asks: the second OK of two quick
 *  ones came from a page that had gone already, and took the one beneath it along. */
export const leavePage = (navigation: FocusAware & {goBack: () => void}) => {
  if (navigation.isFocused()) navigation.goBack();
};

export const canNavigate = (navigation: FocusAware): boolean =>
  navigation.isFocused() && navReady();
