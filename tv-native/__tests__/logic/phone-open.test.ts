// How the phone's pages are opened and left: a second press while the page is still on its way opens nothing
// twice, and "Go to Home" goes there from a page that lies over the places.
const fs = require('fs');
const path = require('path');

const mockDid: {type: string; name?: string}[] = [];
const mockOn: {name: string; params?: object}[] = [{name: 'Home'}];
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => null,
  createNavigationContainerRef: () => ({
    isReady: () => true,
    canGoBack: () => mockOn.length > 1,
    getCurrentRoute: () => mockOn[mockOn.length - 1],
    dispatch: (a: {type: string; name?: string; params?: object}) => {
      mockDid.push(a);
      if (a.type === 'push') mockOn.push({name: a.name!, params: a.params});
      else mockOn.length = 1;
    },
  }),
  StackActions: {push: (name: string, params?: object) => ({type: 'push', name, params}), popToTop: () => ({type: 'top'})},
}));
jest.mock('../../src/party', () => ({party: {current: null}}));
import {goTab, pushPhone} from '../../src/phone/nav';
import {setTab, tabNow} from '../../src/phone/tabs';

beforeEach(() => {
  mockDid.length = 0;
  mockOn.length = 1;
});

test('two presses on one line open one page; another page still opens over it', () => {
  pushPhone('Browse', {kind: 'movie'});
  pushPhone('Browse', {kind: 'movie'});
  pushPhone('Settings');
  pushPhone('Settings', {page: 'account'});
  pushPhone('Settings', {page: 'account'});
  expect(mockOn.map(r => r.name)).toEqual(['Home', 'Browse', 'Settings', 'Settings']);
});

test('Choose together says about itself whether it has the whole screen: a second press is still the same page', () => {
  pushPhone('GroupPick');
  mockOn[1].params = {stage: false};
  pushPhone('GroupPick');
  expect(mockOn.length).toBe(2);
});

test('a place of the dock is on show after goTab, whatever lay over it', () => {
  setTab('browse');
  pushPhone('Pick');
  goTab('home');
  expect(tabNow()).toBe('home');
  expect(mockOn.map(r => r.name)).toEqual(['Home']);
});

// (setTab alone changes the places UNDER an open page: "Go to Home" on Help me choose did nothing one could see)
test('no page that opens over the places changes them without going away itself', () => {
  const dir = path.join(__dirname, '../../src/phone/screens');
  const own = ['Tabs.tsx'];
  for (const f of fs.readdirSync(dir)) if (!own.includes(f)) expect([f, /\bsetTab\(/.test(fs.readFileSync(path.join(dir, f), 'utf8'))]).toEqual([f, false]);
});

// A field that makes capitals of what is typed: with a keyboard that suggests words, "ab" came out as "AAB".
test('every field for a code asks for a keyboard without suggestions', () => {
  const src = path.join(__dirname, '../../src/phone');
  const files = (fs.readdirSync(src, {recursive: true}) as string[]).filter(f => /\.tsx$/.test(f));
  const makes = files.filter(f => /onChangeText=\{[^}]*(toUpperCase|tidyCode)|clean=\{(typedPairCode|v => v\.toUpperCase)/.test(fs.readFileSync(path.join(src, f), 'utf8')));
  expect(makes.length).toBe(4);
  for (const f of makes) expect([f, fs.readFileSync(path.join(src, f), 'utf8').includes('{...CODE_KEYS}')]).toEqual([f, true]);
});
