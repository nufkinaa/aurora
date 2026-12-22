// "Has it really come out, and is this a good copy?" on the TV
// (src/releaseWords.ts): the words are the website's to the letter
// (public/js/releaseWords.js EARLY_CONFIRM — the title page's source list
// and "Get another version" share it), and what may be
// picked for someone is the server's rule (src/media/releasekind.js pickable).
import {heroRelease, isEarly, pickable, sourceBadge} from '../../src/releaseWords';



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

test("the title page's line: only when there is something to say", () => {
  expect(heroRelease(null)).toBeNull();
  expect(heroRelease({state: 'good', line: null, note: null})).toBeNull();
  const r = {state: 'early-only' as const, line: 'Not out in good quality yet — only cinema recordings so far', note: 'In cinemas since 3 Oct 2026'};
  expect(heroRelease(r)).toBe(r);
  expect(heroRelease({state: 'not-out', line: 'Not out to watch at home yet', note: null})?.line).toBe('Not out to watch at home yet');
});
