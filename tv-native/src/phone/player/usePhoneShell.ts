// The phone round the film: landscape by default, the screen kept on and the bars away, the small
// window, fill or fit, and the lock on the controls.
import {useEffect, useRef, useState} from 'react';
import {useWindowDimensions} from 'react-native';
import type {Session} from '../../playback/session';
import {onPipChange, phoneNative} from '../native';

export const usePhoneShell = (p: Session) => {
  const [fit, setFit] = useState<'fit' | 'fill'>('fit');
  const [locked, setLocked] = useState(false);
  const [inPip, setInPip] = useState(false);
  const [landscape, setLandscape] = useState(true);
  const {width, height} = useWindowDimensions();
  // (through the stack: react-native-screens owns the activity's orientation, a direct request is undone)
  const turn = (on: boolean) => {
    setLandscape(on);
    p.navigation.setOptions({orientation: on ? 'landscape' : 'portrait'} as never);
  };
  useEffect(() => {
    phoneNative.setKeepAwake(true);
    phoneNative.setImmersive(true);
    p.navigation.setOptions({orientation: 'landscape'} as never);
    const off = onPipChange(on => {
      setInPip(on);
      if (on) p.set({panel: null, controls: false});
    });
    return () => {
      off();
      phoneNative.setPip(false);
      phoneNative.setKeepAwake(false);
      phoneNative.setImmersive(false);
      phoneNative.setBrightness(-1);
      phoneNative.setOrientation('auto');
    };
  }, [p]);

  // The library lays its picture out when the resize mode or the video's size changes, not when the
  // window does: another mode for a moment after a rotation puts the picture right.
  const [relayout, setRelayout] = useState(false);
  const last = useRef('');
  useEffect(() => {
    const now = `${width}x${height}`;
    const was = last.current;
    last.current = now;
    if (!was || was === now) return;
    setRelayout(true);
    const t = setTimeout(() => setRelayout(false), 80);
    return () => clearTimeout(t);
  }, [width, height]);

  const {uri, paused} = p.s;
  useEffect(() => void phoneNative.setPip(!!uri && !paused, p.shape.w, p.shape.h), [p, uri, paused]);

  const resizeMode: 'stretch' | 'cover' | 'contain' = relayout ? 'stretch' : fit === 'fill' ? 'cover' : 'contain';
  return {fit, setFit, locked, setLocked, inPip, landscape, turn, width, height, resizeMode};
};
export type PhoneShell = ReturnType<typeof usePhoneShell>;
