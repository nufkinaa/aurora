// The page is on the screen and its fade is over: what nobody sees yet may be made now, and is in
// nobody's way. (A page made ahead has not come on yet: pageAhead.ts.)
import {useEffect, useState} from 'react';
import {useIsFocused} from '@react-navigation/native';

const COMING_MS = 450; // the fade (navigation.tsx) and the frames before it
export const useArrived = () => {
  const focused = useIsFocused();
  const [there, setThere] = useState(false);
  useEffect(() => {
    if (there || !focused) return;
    const t = setTimeout(() => setThere(true), COMING_MS);
    return () => clearTimeout(t);
  }, [there, focused]);
  return there;
};
