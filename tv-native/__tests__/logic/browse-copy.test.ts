// What an empty Home says (src/browseCopy.ts).
import {emptyHomeLine} from '../../src/browseCopy';

test('an empty Home on a kids profile says why, not that the server is warming up', () => {
  const k = emptyHomeLine(7);
  expect(k.message).toBe('Nothing for this age here yet.');
  expect(k.detail).toBe('This profile shows titles rated for ages up to 7 — none are in the library yet.');
  expect(k.detail).not.toMatch(/warming|restart/);
  expect(emptyHomeLine(0).detail).toBe('This profile shows titles rated for all ages — none are in the library yet.');
  expect(emptyHomeLine(null).detail).toMatch(/warming up after a restart/);
});
