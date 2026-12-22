// What an empty Home says (src/browseCopy.ts).
import {emptyHomeLine} from '../../src/browseCopy';

test('an empty Home in children mode says why, not that Aurora has just started', () => {
  const k = emptyHomeLine(7);
  expect(k.message).toBe('Nothing for this age here yet');
  expect(k.detail).toBe('Only titles rated for ages up to 7 are shown, and there are none yet.');
  expect(k.detail).not.toMatch(/started/);
  expect(emptyHomeLine(0).detail).toBe('Only titles rated for all ages are shown, and there are none yet.');
  expect(emptyHomeLine(null).detail).toMatch(/just started/);
});
