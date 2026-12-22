// The sliding column of Home and of a title's page: the first screen's words, then the shelves. It starts its
// slide natively, inside the focus change (AuroraSlideColumnView.kt), to the resting place the page measured
// for that shelf. `targets` is this wrapper's own state: a layout event does not re-render the page.
import React, {useLayoutEffect, useRef, useState} from 'react';
import AuroraSlideColumn, {Commands} from '../specs/AuroraSlideColumnNativeComponent';

export type ColumnApi = {setTargets: (next: number[]) => void; slideTo: (to: number) => void};

export default function Column({
  api: out,
  onReady,
  ...rest
}: {api: React.RefObject<ColumnApi | null>; onReady: () => void} & Omit<React.ComponentProps<typeof AuroraSlideColumn>, 'targets'>) {
  const [targets, setTargets] = useState<number[]>([]);
  const host = useRef<React.ElementRef<typeof AuroraSlideColumn> | null>(null);
  // (in the layout phase: a passive effect came after the first onLayout events)
  useLayoutEffect(() => {
    out.current = {
      setTargets: next => setTargets(prev => (prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next)),
      slideTo: to => host.current && Commands.slideTo(host.current, to),
    };
    onReady();
    return () => {
      out.current = null;
    };
  }, [out, onReady]);
  return <AuroraSlideColumn ref={host} targets={targets} {...rest} />;
}
