// The night behind every screen: one baked picture (tools/gen_night.py), mounted once behind the whole
// navigator. Until it has loaded the page colour stands in for it; then that colour and the window's own
// background go, because each is a full-screen fill on every frame that nobody would ever see.
import React, {useCallback, useEffect, useState} from 'react';
import {Image, StyleSheet, View} from 'react-native';
import {dropWindowBackground, restoreWindowBackground} from '../perfTier';
import theme from '../theme';

const NIGHT = require('../assets/night.png');

function Night() {
  const [drawn, setDrawn] = useState(false);
  const onLoad = useCallback(() => setDrawn(true), []);
  useEffect(() => {
    if (!drawn) return;
    const raf = requestAnimationFrame(() => requestAnimationFrame(dropWindowBackground));
    return () => cancelAnimationFrame(raf);
  }, [drawn]);
  // (signed out, the gate screens draw on the window's colour again)
  useEffect(() => () => restoreWindowBackground(), []);
  return (
    <View style={[styles.fill, !drawn && styles.under]} pointerEvents="none">
      <Image source={NIGHT} style={styles.sky} resizeMode="stretch" fadeDuration={0} onLoad={onLoad} />
    </View>
  );
}

export default React.memo(Night);

const fill = {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0} as const;
const styles = StyleSheet.create({
  fill,
  under: {backgroundColor: theme.colors.bg},
  sky: {...fill, width: '100%', height: '100%'},
});
