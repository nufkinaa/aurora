// What belongs to one profile and is held in memory, and the one call that empties all of it.
//
// A module keeps things between screens: the last answer to a request, a warmed list, a prepared trailer. Each
// was fetched as a profile, and the server filters by profile, so none of it may be shown to the next one. A
// module that holds such state registers a function that drops it, here, at module scope; `clearProfileCaches()`
// is called at every profile change and sign-out, before the next profile's first request.
// __tests__/logic/profile-scope.test.ts reads the source and fails when a
// module-scope variable appears that is neither registered here nor listed
// there as not belonging to a profile.
//
// No imports: every module may import this one.
const clearers = new Map<string, () => void>();

/** `name` is the module's file name (one registration per module). */
export const registerProfileCache = (name: string, clear: () => void) => {
  clearers.set(name, clear);
};

export const clearProfileCaches = () => {
  for (const [name, clear] of clearers) {
    try {
      clear();
    } catch (e) {
      console.log('[profile] could not clear', name, (e as Error)?.message);
    }
  }
};

/** Test-only. */
export const registeredProfileCaches = () => [...clearers.keys()];
