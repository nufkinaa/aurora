// The microphone on Search: its button, the remote's own key, and being opened by either. The words
// are searched as they were heard; the server tidies them ("search for the film Inception").
import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Animated, BackHandler} from 'react-native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {RootStackParamList} from './navigation';
import {personNow, setPersonPref} from './personSync';
import {createVoice, nativeVoiceDeps, setSearchVoiceKey, voiceAvailability, VoiceController} from './voice';
import {LANG_NAME, LANG_SELF, otherLang, voiceActive, voiceLangFor, VoiceLang, voiceMessage, VoiceState, VOICE_IDLE} from './voiceLogic';

const OPEN_WAIT = 250; // (the screen is on its way in)

export function useSearchVoice(navigation: NativeStackNavigationProp<RootStackParamList, 'Search'>, opened: boolean, onHeard: (text: string) => void) {
  const [state, setState] = useState<VoiceState>(VOICE_IDLE);
  const level = useRef(new Animated.Value(0)).current; // (eight a second: they move the dot, not the page)
  const ctl = useRef<VoiceController | null>(null);
  const heard = useRef(onHeard);
  heard.current = onHeard;
  useEffect(() => {
    const c = createVoice(nativeVoiceDeps(), (s, l) => {
      setState(s);
      level.setValue(l);
      if (s.phase !== 'heard') return;
      c.done();
      heard.current(s.text);
    });
    ctl.current = c;
    return () => {
      c.dispose();
      ctl.current = null;
    };
  }, [level]);

  // the person's language (on their profile, the same on the website), else the TV's
  const start = useCallback(async (lang?: VoiceLang) => {
    const box = await voiceAvailability();
    ctl.current?.start(lang || voiceLangFor(personNow()?.voiceLang, box?.locale));
  }, []);
  const stop = useCallback(() => ctl.current?.cancel(), []);
  const press = useCallback(() => {
    const c = ctl.current;
    if (c && voiceActive(c.state())) c.stop();
    else start();
  }, [start]);
  const other = otherLang(state.lang);
  const switchLang = useCallback(() => {
    setPersonPref('voiceLang', other);
    start(other);
  }, [other, start]);

  const on = voiceActive(state);
  const failed = state.phase === 'error';
  // (a layout effect: a tab of the phone put away is frozen, and Back would stay with it)
  useLayoutEffect(() => {
    if (!on && !failed) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      stop();
      setState(VOICE_IDLE);
      return true;
    });
    return () => sub.remove();
  }, [on, failed, stop]);

  // The remote's key starts listening here while this screen is the one on top.
  useEffect(() => {
    const listen = () => setSearchVoiceKey(() => start());
    listen();
    const a = navigation.addListener('focus', listen);
    const b = navigation.addListener('blur', () => {
      setSearchVoiceKey(null);
      stop();
    });
    return () => {
      setSearchVoiceKey(null);
      a();
      b();
    };
  }, [navigation, start, stop]);
  // (dropping the param runs this effect again: only the screen's end cancels the wait)
  const wait = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!opened) return;
    navigation.setParams({voice: undefined});
    if (wait.current) clearTimeout(wait.current);
    wait.current = setTimeout(() => start(), OPEN_WAIT);
  }, [opened, navigation, start]);
  useEffect(
    () => () => {
      if (wait.current) clearTimeout(wait.current);
    },
    [],
  );

  return {
    on,
    failed,
    /** How loud, 0 to 1. */
    level,
    /** The words so far. */
    words: on ? state.interim : '',
    says: voiceMessage(state, 'tv') || (on ? `Listening in ${LANG_NAME[state.lang]}` : ''),
    other: on || ['language', 'no-match', 'no-speech'].includes(state.error || '') ? LANG_SELF[other] : null,
    press,
    stop,
    switchLang,
  };
}
