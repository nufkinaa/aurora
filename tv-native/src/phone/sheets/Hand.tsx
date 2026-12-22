// The owner of a sheet's hand on it: stands inside, and `to.current(then)` sends the sheet away.
import {MutableRefObject} from 'react';
import {useCloseSheet} from '../ui/Sheet';

export type Closer = MutableRefObject<((then?: () => void) => void) | null>;
export default function Hand({to}: {to: Closer}) {
  to.current = useCloseSheet();
  return null;
}
