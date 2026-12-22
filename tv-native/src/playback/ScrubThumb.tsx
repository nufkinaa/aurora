// One small picture of the film: a box with the whole sheet behind it, moved so that the wanted picture
// shows through. The next quarter of an hour is then a move, not a new picture.
import React, {useEffect} from 'react';
import {Image, NativeModules, StyleProp, StyleSheet, Text, View, ViewStyle} from 'react-native';
import type {ImgSource} from '../api';
import {isLowRam} from '../perfTier';
import {ScrubIndex, sheetsToWarm, tileLayout, WARM_SHEETS, WARM_SHEETS_LOW_RAM} from './scrubPreview';

const THUMB_EDGE = 1.5;

const fmt = (s: number) => {
  const a = Math.max(0, Math.floor(s));
  const h = Math.floor(a / 3600);
  const m = Math.floor((a % 3600) / 60);
  const sec = a % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(sec).padStart(2, '0')}`;
};

// Fetched and decoded ahead by the native side, which can send the session's headers (Image.prefetch
// cannot).
type Native = {prefetch: (uri: string, headers: Record<string, string> | null) => Promise<string>};
const native = (NativeModules as {AuroraArt?: Native}).AuroraArt;
const warmed = new Set<string>();

function warmScrubSheet(src: ImgSource | null | undefined) {
  if (!src || !src.uri || warmed.has(src.uri)) return;
  warmed.add(src.uri);
  if (native) {
    native.prefetch(src.uri, src.headers || null).then(
      r => {
        if (r === 'fail') warmed.delete(src.uri);
      },
      () => warmed.delete(src.uri),
    );
  } else if (!src.headers) {
    Image.prefetch(src.uri).catch(() => warmed.delete(src.uri));
  }
}

/** The sheet under `t` and its neighbours (fewer on a low-memory box). */
export function warmScrubAround(index: ScrubIndex, sources: (ImgSource | null)[], t: number, dir = 0) {
  for (const n of sheetsToWarm(index, t, dir, isLowRam() ? WARM_SHEETS_LOW_RAM : WARM_SHEETS)) warmScrubSheet(sources[n]);
}

export type ScrubPics = {index: ScrubIndex; sources: (ImgSource | null)[]};

type ScrubThumbProps = {
  index: ScrubIndex;
  sources: (ImgSource | null)[];
  t: number;
  width: number;
  showTime?: boolean;
  style?: StyleProp<ViewStyle>;
};

export const thumbOuterWidth = (width: number) => width + 2 * THUMB_EDGE;

export default function ScrubThumb({index, sources, t, width, showTime = true, style}: ScrubThumbProps) {
  const l = tileLayout(index, t, width);
  const src = sources[l.tile.sheet] || null;
  // moving into another sheet: have the ones beyond it ready too
  useEffect(() => {
    warmScrubAround(index, sources, t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, sources, l.tile.sheet]);
  return (
    <View style={[s.wrap, style]} pointerEvents="none">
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
      {showTime ? <Text style={s.time}>{fmt(t)}</Text> : null}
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
  time: {
    marginTop: 4,
    color: '#ffffff',
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: {width: 0, height: 1},
    textShadowRadius: 6,
  },
});
