// The white copy of a button gives its words a hair more room than the button itself has (Focusable.tsx).
jest.mock('@react-navigation/native', () => ({useIsFocused: () => true}));
jest.mock('../../src/telemetry', () => ({uiHit: () => {}}));

import {roomForWords} from '../../src/components/Focusable';

test('words in the middle keep their place: both sides give way', () => {
  expect(roomForWords({flexDirection: 'row', justifyContent: 'center', paddingHorizontal: 18})).toEqual({paddingLeft: 17, paddingRight: 17});
  expect(roomForWords({alignItems: 'center', padding: 8})).toEqual({paddingLeft: 7, paddingRight: 7});
});

test('words at the start stay there: only their end gives way', () => {
  expect(roomForWords({flexDirection: 'row', justifyContent: 'flex-start', paddingHorizontal: 18})).toEqual({paddingRight: 17});
  expect(roomForWords({flexDirection: 'row', paddingLeft: 18, paddingRight: 11})).toEqual({paddingRight: 10});
});

test('an icon alone has nothing to give', () => {
  expect(roomForWords({flexDirection: 'row', justifyContent: 'center', paddingHorizontal: 0})).toEqual({paddingLeft: 0, paddingRight: 0});
});
