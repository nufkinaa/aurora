// The subtitles, drawn here and not by the native player, in the person's own look. It looks when the
// words change, and five times a second for a film that was moved; only new words are drawn, so the
// player around it is never drawn for them.
import React, {useEffect, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {CueText} from '../../playerOptions';
import type {CueLook} from '../../subStyle';
import {Cue, cuesAt} from '../cues';

const LOOK_MS = 200;

export default React.memo(function Cues({cues, time, rate, late, sizePx, look, bottom, top, right}: {
  cues: Cue[] | null;
  time: () => number; // where the film is, in seconds
  rate: number; // of those in a second
  late: number; // the person's own shift, later is positive
  sizePx: number;
  look: CueLook;
  bottom?: number;
  top?: number; // instead: under a picture that leaves room there
  // what a panel takes from the picture
  right: number;
}) {
  const [text, setText] = useState('');
  useEffect(() => {
    if (!cues?.length) return setText('');
    let was = NaN;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const at = time() - late;
      const now = cuesAt(cues, at);
      setText(now.text);
      // (a film that stands has no next words)
      timer = setTimeout(tick, at === was ? LOOK_MS : Math.max(10, Math.min(LOOK_MS, ((now.till - at) / rate) * 1000)));
      was = at;
    };
    tick();
    return () => clearTimeout(timer);
  }, [cues, time, rate, late]);
  if (!text) return null;
  return (
    <View pointerEvents="none" style={[styles.at, {bottom, top, right}, right > 0 && styles.beside]}>
      <CueText text={text} sizePx={sizePx} look={look} />
    </View>
  );
});

const styles = StyleSheet.create({
  at: {position: 'absolute', left: 0, alignItems: 'center', paddingHorizontal: '8%'},
  beside: {paddingHorizontal: 16},
});
