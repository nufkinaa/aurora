// React Native asks about EVERY native view there is the first time UIManager is imported: the answer is
// put together by reflection, and UIManager.js then copies the object, which asks each "lazy" view as well.
// On the Mi TV that was 0.45 s of every start, for some ninety views of which the first screen shows ten.
// Here the list stays empty, and a view is asked about when somebody wants to know (getViewManagerConfig
// does so by itself, with getConstantsForViewManager). MUST be imported before React Native.
type Constants = Record<string, unknown>;
const NAME = 'RN$LegacyInterop_UIManager_getConstants';
const native = globalThis as unknown as Record<string, (() => Constants) | undefined>;
const everything = native[NAME];

if (everything) {
  native[NAME] = () => {
    const known: Constants = {LazyViewManagersEnabled: true}; // (event names come from getDefaultEventTypes, as before)
    // the one entry React Native reads by name: not enumerable, or the copying would ask for it
    Object.defineProperty(known, 'AccessibilityEventTypes', {get: () => everything().AccessibilityEventTypes});
    return known;
  };
}

export {};
