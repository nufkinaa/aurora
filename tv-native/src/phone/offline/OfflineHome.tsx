// Aurora was opened and no server answers: what is on this phone plays from here. No profile has to be in (a
// copy knows whose it is): the ones of whoever was in last. With nothing here, `fallback` says so.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AppState, BackHandler, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {HeroItem, resolveServer} from '../../api';
import {overlayOpen} from '../../overlay';
import {loadSession} from '../../storage';
import {phoneNative} from '../native';
import PhoneOverlays from '../Overlays';
import Grid from '../ui/Grid';
import Head from '../ui/Head';
import {Trouble} from '../ui/Note';
import {hereOf, HereItem} from './hereRules';
import {hereGroup, menuHere, openHere, useFree, watchedOf} from './Here';
import {Saved, UNDO_MS, useOfflineOf} from './store';

const AGAIN_MS = 8000;

export default function OfflineHome({onRetry, fallback}: {onRetry: () => void; fallback: React.ReactNode}) {
  const insets = useSafeAreaInsets();
  const [who, setWho] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    loadSession().then(
      x => setWho(x.profileId || null),
      () => setWho(null),
    );
  }, []);
  const copies = useOfflineOf(who ?? null);
  const items = useMemo(() => hereOf(copies), [copies]);
  const free = useFree(copies.length);
  // (the last one was taken off: the page stays while that can be undone)
  const [stays, setStays] = useState(false);
  useEffect(() => {
    if (items.length) return setStays(true);
    const t = setTimeout(() => setStays(false), UNDO_MS);
    return () => clearTimeout(t);
  }, [items.length]);
  const [playing, setPlaying] = useState<string | null>(null);
  const stop = useCallback(() => {
    phoneNative.setOrientation('auto');
    setPlaying(null);
  }, []);
  // Aurora is asked for again and again: the app opens by itself once it answers, never over a film or a sheet
  const again = useRef(onRetry);
  again.current = onRetry;
  useEffect(() => {
    if (playing) return;
    let on = true;
    let t: ReturnType<typeof setTimeout>;
    const ask = async () => {
      const there = AppState.currentState === 'active' && !!(await resolveServer().catch(() => null));
      if (!on) return;
      if (there && !overlayOpen()) again.current();
      else t = setTimeout(ask, AGAIN_MS);
    };
    t = setTimeout(ask, AGAIN_MS);
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [playing]);
  // (there is no navigator here: Back closes the film, not Aurora)
  useEffect(() => {
    if (!playing) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => (stop(), true));
    return () => sub.remove();
  }, [playing, stop]);
  const play = useCallback((c: Saved) => setPlaying(c.id), []);
  const press = useCallback((i: HeroItem) => openHere(i as HereItem, play), [play]);
  const menu = useCallback((i: HeroItem) => menuHere(i as HereItem, play), [play]);
  if (who === undefined) return null;
  if (playing && who) {
    // (loaded only when it is wanted: this page comes up at the start)
    const {OfflinePlayerView} = require('../screens/OfflinePlayer') as typeof import('../screens/OfflinePlayer');
    return (
      <View style={StyleSheet.absoluteFill}>
        <OfflinePlayerView id={playing} profileId={who} onBack={stop} onNext={setPlaying} orient={o => phoneNative.setOrientation(o)} />
      </View>
    );
  }
  if (!items.length && !stays) return <>{fallback}</>;
  return (
    <View style={s.root}>
      <Grid
        groups={[hereGroup(items, {free, watched: watchedOf(items)})]}
        words={wordsOf}
        more
        onPress={press}
        onMenu={menu}
        bottom={insets.bottom + 24}
        header={
          <>
            <Head title="Downloads" />
            <Trouble left text="Can't reach Aurora. What's on this device still plays." uiId="saved.rest.retry" onAgain={onRetry} />
          </>
        }
      />
      <PhoneOverlays film />
    </View>
  );
}
const wordsOf = (i: HeroItem) => (i as HereItem).mark;

const s = StyleSheet.create({root: {flex: 1}});
