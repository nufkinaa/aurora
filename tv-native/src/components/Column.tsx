// The sliding column of Home and of a title's page: the first screen's words, then the shelves. It starts its
// slide natively, inside the focus change (AuroraSlideColumnView.kt), to the resting place the page measured
// for that shelf. `targets` is this wrapper's own state: a layout event does not re-render the page.
import React, {useLayoutEffect, useState} from 'react';
import AuroraSlideColumn from '../specs/AuroraSlideColumnNativeComponent';

export type ColumnApi = {setTargets: (next: number[]) => void};

export default function Column({
  api: out,
  onReady,
  ...rest
}: {api: React.RefObject<ColumnApi | null>; onReady: () => void} & Omit<React.ComponentProps<typeof AuroraSlideColumn>, 'targets'>) {
  const [targets, setTargets] = useState<number[]>([]);
  // (in the layout phase: a passive effect came after the first onLayout events)
  useLayoutEffect(() => {
    out.current = {
      setTargets: next => setTargets(prev => (prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next)),
    };
    onReady();
    return () => {
      out.current = null;
    };
  }, [out, onReady]);
  return <AuroraSlideColumn targets={targets} {...rest} />;
}
