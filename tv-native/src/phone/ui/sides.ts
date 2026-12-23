// Held sideways, the camera and the system's buttons take a strip of the page. Every page keeps its words
// out of it (the navigator's padding); a title's picture and the bar's shade go on to the glass.
import {useWindowDimensions} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

export function useSides() {
  const {left, right} = useSafeAreaInsets();
  const {width} = useWindowDimensions();
  const any = left > 0 || right > 0;
  return {
    left,
    right,
    /** what a page has between them */
    width: width - left - right,
    /** something laid over the page that goes on past them */
    out: any ? {left: -left, right: -right} : null,
    /** a list that does, and what is in it that does not */
    list: any ? {marginLeft: -left, marginRight: -right} : null,
    inList: any ? {paddingLeft: left, paddingRight: right} : null,
  };
}
