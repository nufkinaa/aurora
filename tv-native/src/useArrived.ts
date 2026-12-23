// The page is on the screen and its fade is over: what nobody sees yet may be made now, and is in
// nobody's way.
import {useEffect, useState} from 'react';
import {useIsFocused} from '@react-navigation/native';

const COMING_MS = 380; // the fade (navigation.tsx) and the frames before it
/** `restMs`: a page made ahead (pageAhead.ts) that is still waiting after this long gets the rest as well,
 *  and is whole when it comes on. */
export const useArrived = (restMs = 0) => {
  const focused = useIsFocused();
  const [there, setThere] = useState(false);
  useEffect(() => {
    if (there || !(focused || restMs)) return;
    const t = setTimeout(() => setThere(true), focused ? COMING_MS : restMs);
    return () => clearTimeout(t);
  }, [there, focused, restMs]);
  return there;
};
