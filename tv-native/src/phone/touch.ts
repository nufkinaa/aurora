// A finger comes down on something, and what lies behind it is asked for before it lifts: that is about a
// tenth of a second, and most of what a page waits for. A finger that only scrolls is off again sooner.
import type {HeroItem} from '../api';
import {warmTouch} from '../prefetch';

const STAYS_MS = 50;
let on: ReturnType<typeof setTimeout> | null = null;
export const fingerOff = () => {
  if (on) clearTimeout(on);
  on = null;
};
export const fingerOn = (item: HeroItem) => {
  fingerOff();
  on = setTimeout(() => {
    on = null;
    warmTouch(item);
  }, STAYS_MS);
};
