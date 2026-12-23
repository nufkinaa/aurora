// Takes back what was just done, in one press beside the button that did it (`from`). A toast's own Undo
// is out of the remote's reach. It is there for a while, and as long as the focus is on it; it never asks
// for the focus, so whoever goes on does not meet it.
import React, {useEffect, useRef, useState} from 'react';
import Btn from './Btn';
import {noteOwnFocusMove} from '../focus';
import {UNDO_MS, UndoOf} from '../toast';

type Props = {of: UndoOf | null; from: React.RefObject<unknown>; uiId: string; onFocusChange?: (on: boolean) => void};
export default function UndoBtn({of, from, uiId, onFocusChange}: Props) {
  const [over, setOver] = useState<UndoOf | null>(null);
  const here = useRef(false);
  const late = useRef(false);
  useEffect(() => {
    if (!of) return;
    late.current = false;
    const t = setTimeout(() => (here.current ? (late.current = true) : setOver(of)), UNDO_MS);
    return () => clearTimeout(t);
  }, [of]);
  if (!of || over === of) return null;
  return (
    <Btn
      uiId={uiId}
      label="Undo"
      onFocusChange={on => {
        here.current = on;
        onFocusChange?.(on);
        if (!on && late.current) setOver(of);
      }}
      onPress={() => {
        // (the focus first: a button that goes while it has it leaves the remote with nothing)
        noteOwnFocusMove();
        (from.current as {requestTVFocus?: () => void} | null)?.requestTVFocus?.();
        here.current = false;
        setOver(of);
        of.undo();
      }}
    />
  );
}
