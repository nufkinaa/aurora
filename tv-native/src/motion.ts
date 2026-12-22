// Two motions every screen shares. (The slides live in native: AuroraRowView, AuroraSlideColumnView.)
import {useEffect, useRef, startTransition} from 'react';
import {Animated} from 'react-native';
import {EASE, motion} from './theme';

/** State that changes what is MOUNTED, moved off the input path. React may
 *  interrupt it for the next keypress instead of finishing it first. */
export const defer = (fn: () => void) => startTransition(fn);

/** A page's entry: it fades in and rises 10 dp. For the PAGE, not the screen root: the nav rail stays still. */
export function useScreenIn() {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, {
      toValue: 1,
      duration: motion.med,
      easing: EASE,
      useNativeDriver: true,
      isInteraction: false,
    }).start();
  }, [v]);
  return {
    opacity: v,
    transform: [{translateY: v.interpolate({inputRange: [0, 1], outputRange: [10, 0]})}],
  };
}
