// The subtitles, drawn here and not by the native player, in the person's own look. It looks five times
// a second and draws only when the words change, so the player around it is never drawn for them.
import React, {useEffect, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {CueText} from '../../playerOptions';
import type {CueLook} from '../../subStyle';
import {Cue, cueTextAt} from '../cues';

const LOOK_MS = 200;

export default React.memo(function Cues({cues, time, late, sizePx, look, bottom, top, right}: {
  cues: Cue[] | null;
  time: () => number; // where the film is, in seconds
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
    const tick = () => setText(cueTextAt(cues, time() - late));
    tick();
    const iv = setInterval(tick, LOOK_MS);
    return () => clearInterval(iv);
  }, [cues, time, late]);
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
