// Opening the Calendar as a section (What's new's button): back to Home, then the Calendar on top.
jest.mock('../../src/api', () => ({api: {}}));
jest.mock('../../src/profileScope', () => ({registerProfileCache: () => {}}));
jest.mock('../../src/storage', () => ({loadNewSeen: () => Promise.resolve(null), saveNewSeen: () => {}}));
jest.mock('../../src/update', () => ({APP_VERSION: '0.0.0'}));
jest.mock('../../src/navLock', () => ({canNavigate: () => true}));

import {goSection} from '../../src/navSection';

const navOn = (name: string) => ({
  getState: () => ({index: 0, routes: [{name, key: `${name}-1`}]}),
  popToTop: jest.fn(),
  push: jest.fn(),
});

test('pressing it goes back to Home and opens the Calendar', () => {
  const nav = navOn('Home');
  goSection(nav as never, 'home', 'calendar');
  expect(nav.popToTop).toHaveBeenCalled();
  expect(nav.push).toHaveBeenCalledWith('Calendar');
});

test('pressing it on the Calendar does nothing', () => {
  const nav = navOn('Calendar');
  goSection(nav as never, 'calendar', 'calendar');
  expect(nav.popToTop).not.toHaveBeenCalled();
  expect(nav.push).not.toHaveBeenCalled();
});
