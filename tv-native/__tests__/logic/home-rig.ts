// What the TV's Home stands on, still: for the tests that look at one thing of it.
export {};
jest.mock('@react-navigation/native', () => ({StackActions: {}, createNavigationContainerRef: () => ({isReady: () => false})}));
jest.mock('../../src/rootNav', () => ({navRef: {isReady: () => false}}));
jest.mock('../../src/navSection', () => ({useMe: () => ({name: 'A'})}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1', switchProfile: () => {}})}));
jest.mock('../../src/components/HeroTrailer', () => ({makeFilm: () => ({get: () => null}), useQuietTrailer: () => () => {}}));
jest.mock('../../src/homeScreen', () => ({useHomeScreenLinks: () => {}}));
jest.mock('../../src/useParties', () => ({useParties: () => []}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/useUpdateOffer', () => ({useUpdateOffer: () => {}}));
jest.mock('../../src/prefetch', () => ({warmItem: () => {}, warmSections: () => {}}));
jest.mock('../../src/useSuggestion', () => ({useSuggestion: () => ({lead: {get: () => null, set: () => {}, aim: () => {}, subscribe: () => () => {}}, start: () => {}, stop: () => {}, plays: () => {}, another: () => {}, others: () => false, dismiss: () => {}, undo: null})}));
