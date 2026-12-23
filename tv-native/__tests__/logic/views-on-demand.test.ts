// src/viewsOnDemand.ts: nothing is asked of the native views at start, only when one is wanted.
const NAME = 'RN$LegacyInterop_UIManager_getConstants';
const world = globalThis as unknown as Record<string, unknown>;

const start = () => {
  const everything = jest.fn(() => ({AccessibilityEventTypes: {typeViewFocused: 8}, ViewManagerNames: ['A', 'B'], RCTVideo: {}}));
  world[NAME] = everything;
  jest.isolateModules(() => {
    require('../../src/viewsOnDemand');
  });
  return {everything, constants: (world[NAME] as () => Record<string, unknown>)()};
};

afterEach(() => {
  delete world[NAME];
});

test('copying the constants, as UIManager.js does, asks the native side nothing', () => {
  const {everything, constants} = start();
  expect({...constants}).toEqual({LazyViewManagersEnabled: true});
  expect(everything).not.toHaveBeenCalled();
});

test('a view can still be written in once it is known', () => {
  const {constants} = start();
  constants.RCTVideo = {NativeProps: {}};
  expect(constants.RCTVideo).toEqual({NativeProps: {}});
});

test('the event numbers of accessibility are there for who asks', () => {
  const {everything, constants} = start();
  expect(constants.AccessibilityEventTypes).toEqual({typeViewFocused: 8});
  expect(everything).toHaveBeenCalledTimes(1);
});

test('both entries import it before React Native and the app', () => {
  const {readFileSync} = jest.requireActual('fs');
  for (const entry of ['index.js', 'index.phone.js']) {
    const imports: string[] = readFileSync(`${__dirname}/../../${entry}`, 'utf8').match(/^import .*$/gm);
    const before = imports.slice(0, imports.findIndex(l => l.includes('viewsOnDemand')));
    expect(before.filter(l => !l.includes('./src/phone/mark'))).toEqual([]); // (that one imports nothing)
    expect(imports.join()).toContain('viewsOnDemand');
  }
});

export {};
