// The small pictures over the bar while the marker moves: only for a film on the server's disk, and only
// once the server has cut them (asked again the first time the bar comes up a while later).
import {useEffect, useRef} from 'react';
import {api, imgSrc} from '../../api';
import {readScrubIndex, SCRUB_REASK_MS} from '../scrubPreview';
import {warmScrubAround} from '../ScrubThumb';
import type {Session} from '../session';
import {fileOf} from './label';

export const usePictures = (p: Session) => {
  const {item, controls} = p.s;
  const known = !!item && !p.stream;
  const again = useRef<{at: number; ask: () => void} | null>(null);
  useEffect(() => {
    if (!known) return;
    let live = true;
    const ask = (last: boolean) => {
      api
        .scrubIndex(fileOf(p))
        .then(readScrubIndex, () => null)
        .then(index => {
          if (!live) return;
          if (index) {
            const sources = index.sheets.map(x => imgSrc(x));
            p.set({pics: {index, sources}});
            warmScrubAround(index, sources, p.cur);
          } else if (!last) again.current = {at: Date.now(), ask: () => ask(true)};
        });
    };
    ask(false);
    return () => {
      live = false;
      again.current = null;
    };
  }, [p, known]);
  useEffect(() => {
    const r = again.current;
    if (!controls || !r || Date.now() - r.at < SCRUB_REASK_MS) return;
    again.current = null;
    r.ask();
  }, [controls]);
};
