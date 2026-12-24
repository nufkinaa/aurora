// One small picture of the film: a box with the whole sheet behind it, moved so that the wanted picture
// shows through. The next quarter of an hour is then a move, not a new picture.
import React, {useEffect, useRef} from 'react';
import {Image, NativeModules, StyleSheet, View} from 'react-native';
import type {ImgSource} from '../api';
import {isLowRam} from '../perfTier';
import {ScrubIndex, sheetsToWarm, tileLayout, WARM_SHEETS, WARM_SHEETS_LOW_RAM} from './scrubPreview';

const THUMB_EDGE = 1.5;

// Fetched and decoded ahead by the native side, which can send the session's headers (Image.prefetch
// cannot), and which alone knows what is still in memory: asked again, it does nothing for that.
type Native = {prefetch: (uri: string, headers: Record<string, string> | null) => Promise<string>};
const native = (NativeModules as {AuroraArt?: Native}).AuroraArt;

/** The sheet under `t` and its neighbours (fewer on a low-memory box). */
export function warmScrubAround(index: ScrubIndex, sources: (ImgSource | null)[], t: number, dir = 0) {
  for (const n of sheetsToWarm(index, t, dir, isLowRam() ? WARM_SHEETS_LOW_RAM : WARM_SHEETS)) {
    const src = sources[n];
    if (src) native?.prefetch(src.uri, src.headers || null);
  }
}

export type ScrubPics = {index: ScrubIndex; sources: (ImgSource | null)[]};

export const thumbOuterWidth = (width: number) => width + 2 * THUMB_EDGE;

export default function ScrubThumb({index, sources, t, width}: ScrubPics & {t: number; width: number}) {
  const l = tileLayout(index, t, width);
  const {i, sheet} = l.tile;
  const src = sources[sheet] || null;
  const way = useRef({i, dir: 0}).current;
  if (i !== way.i) {
    way.dir = Math.sign(i - way.i);
    way.i = i;
  }
  // moving into another sheet, or the other way: have the ones it comes to ready too
  useEffect(() => {
    warmScrubAround(index, sources, t, way.dir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, sources, sheet, way.dir]);
  return (
    <View style={s.wrap} pointerEvents="none">
      <View style={[s.box, {width: l.boxW + 2 * THUMB_EDGE, height: l.boxH + 2 * THUMB_EDGE}]}>
        {src ? (
          <Image
            source={src}
            fadeDuration={0}
            resizeMode="stretch"
            style={{position: 'absolute', left: l.left, top: l.top, width: l.sheetW, height: l.sheetH}}
          />
        ) : null}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: {alignItems: 'center'},
  box: {
    borderRadius: 6,
    overflow: 'hidden',
    borderWidth: THUMB_EDGE,
    borderColor: 'rgba(255,255,255,0.75)',
    // (no shadow: this box moves up to 30 times a second on a weak TV)
    backgroundColor: '#05060c',
  },
});
