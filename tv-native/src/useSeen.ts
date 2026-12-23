// The page has been looked at: what it does for somebody, and not just to be ready, may be done. (One made
// ahead, pageAhead.ts, is not looked at yet.)
import {useRef} from 'react';

export const useSeen = (live: boolean) => {
  const seen = useRef(live);
  seen.current = seen.current || live;
  return seen.current;
};
