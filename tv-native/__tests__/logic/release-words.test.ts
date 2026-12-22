// "Has it really come out, and is this a good copy?" (src/releaseWords.ts): what may be picked for someone is
// the server's rule (src/media/releasekind.js pickable).
import {isEarly, pickable, sourceBadge} from '../../src/releaseWords';

test('early, pickable, badge', () => {
  expect(isEarly({cam: true})).toBe(true);
  expect(isEarly({prerelease: 'screener'})).toBe(true);
  expect(isEarly({hardsub: true})).toBe(false);
  expect(pickable({cam: true})).toBe(false);
  expect(pickable({dubbed: true})).toBe(false);
  expect(pickable({hardsub: true})).toBe(true);
  expect(pickable({})).toBe(true);
  expect(pickable(null)).toBe(false);
  expect(sourceBadge({cam: true, badge: 'TS'})).toBe('TS');
  expect(sourceBadge({cam: true})).toBe('Cam'); // an older server
  expect(sourceBadge({hardsub: true, badge: 'BURNED-IN SUBS'})).toBe('BURNED-IN SUBS');
  expect(sourceBadge({})).toBeNull();
});
