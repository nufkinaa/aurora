// The small pictures over the bar while the marker moves: only for a film on the server's disk, and only
// once the server has cut them (asked again the first time the bar comes up a while later).
import {useEffect, useRef} from 'react';
import {api, imgSrc} from '../../api';
import {readScrubIndex, SCRUB_REASK_MS} from '../scrubPreview';
import {warmScrubAround} from '../ScrubThumb';
import type {Session} from '../session';
import {fileOf} from './label';

const WARM_AGAIN_MS = 5 * 60000; // (a sheet is a quarter of an hour of film)

export const usePictures = (p: Session) => {
  const {item, controls, pics, pictured} = p.s;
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
          if (index) p.set({pics: {index, sources: index.sheets.map(x => imgSrc(x))}});
          else if (!last) again.current = {at: Date.now(), ask: () => ask(true)};
        });
    };
    ask(false);
    return () => {
      live = false;
      again.current = null;
    };
  }, [p, known]);
  // The sheets round the place the film is at are ready before the first press: from the first picture on
  // (before it the place is not known, and the start has better things to do), and on as the film goes on.
  useEffect(() => {
    if (!pics || !pictured) return;
    const warm = () => warmScrubAround(pics.index, pics.sources, p.cur);
    warm();
    if (p.lowRam) return;
    const iv = setInterval(warm, WARM_AGAIN_MS);
    return () => clearInterval(iv);
  }, [p, pics, pictured]);
  useEffect(() => {
    const r = again.current;
    if (!controls || !r || Date.now() - r.at < SCRUB_REASK_MS) return;
    again.current = null;
    r.ask();
  }, [controls]);
};
