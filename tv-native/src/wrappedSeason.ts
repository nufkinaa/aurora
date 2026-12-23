// Wrapped season: the shortcut to Aurora Wrapped on Home (the TV's rail,
// the phone's strip under the greeting). ONE moment for both apps, kept here
// and nowhere else: the shortcut is gone at midnight between 2026 and 2027 in
// Israel (2027-01-01 00:00 Asia/Jerusalem = 2026-12-31 22:00 UTC — winter
// time, UTC+2). Wrapped itself stays where it always is (Settings on the TV,
// More on the phone); only the shortcut leaves.
// Tested in __tests__/logic/wrapped-season.test.ts.

export const WRAPPED_SHORTCUT_ENDS = '2026-12-31T22:00:00Z';
const ENDS_MS = Date.parse(WRAPPED_SHORTCUT_ENDS);

/** Is the Home shortcut shown at `now` (ms)? False from the end moment on. */
export const wrappedShortcutOn = (now: number = Date.now()): boolean => Number.isFinite(now) && now < ENDS_MS;

/** How long until it goes (ms; 0 when it has): a Home that stays open over midnight uses it to let go. */
export const wrappedShortcutLeft = (now: number = Date.now()): number => Math.max(0, ENDS_MS - now);

/** The TV's line in the rail. */
export const WRAPPED_LABEL = 'Wrapped 2026';

// ---- for a screen ----
import {useEffect, useState} from 'react';
import {AppState} from 'react-native';

const TIMER_MAX = 2_000_000_000; // (a timer cannot be set further away than ~24.8 days)

/** True while the shortcut is in season; turns false by itself at the end moment, even on a
 *  Home that was opened before it and never left. (A timer stands still while the box sleeps, so
 *  waking up asks again.) */
export const useWrappedShortcut = (): boolean => {
  const [on, setOn] = useState(() => wrappedShortcutOn());
  useEffect(() => {
    if (!on) return;
    let id: ReturnType<typeof setTimeout>;
    const arm = () => {
      clearTimeout(id);
      const left = wrappedShortcutLeft();
      if (left <= 0) return setOn(false);
      id = setTimeout(arm, Math.min(left + 50, TIMER_MAX));
    };
    arm();
    const awake = AppState.addEventListener('change', s => s === 'active' && arm());
    return () => {
      clearTimeout(id);
      awake.remove();
    };
  }, [on]);
  return on;
};
