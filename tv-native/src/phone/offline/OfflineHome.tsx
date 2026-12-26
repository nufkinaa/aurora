// Aurora was opened and no server answers: what is on this phone plays from here. No profile has to be in (a
// copy knows whose it is): the ones of whoever was in last. With nothing here, `fallback` says so. A poster
// opens the title's page (../title/here); there is no navigator here, so Back closes what stands on top.
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {BackHandler, StyleSheet, View} from 'react-native';
import {NavigationContext} from '@react-navigation/native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {HeroItem} from '../../api';
import {loadSession} from '../../storage';
import {phoneNative} from '../native';
import PhoneOverlays from '../Overlays';
import Grid from '../ui/Grid';
import Head from '../ui/Head';
import {Trouble} from '../ui/Note';
import Body from '../title/Body';
import {useHere} from '../title/here';
import {cardOf, hereOf, HereItem, titleIdOf} from './hereRules';
import {hereGroup, menuHere, useFree, watchedOf} from './Here';
import {followPages} from './pages';
import {stillPlays, useWhy, Why} from './reach';
import {setStanding} from './standing';
import {offlineRead, onCopies, Saved, UNDO_MS, useOfflineOf} from './store';

type Props = {onRetry: () => void; busy: React.MutableRefObject<boolean>; fallback: React.ReactNode};
/** Nothing is said before it is known what is here. */
export default function OfflineHome(props: Props) {
  const [who, setWho] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    Promise.all([loadSession().catch(() => null), offlineRead]).then(([x]) => setWho(x?.profileId || null));
  }, []);
  return who === undefined ? null : <Home who={who} {...props} />;
}

function Home({who, onRetry, busy, fallback}: Props & {who: string | null}) {
  const insets = useSafeAreaInsets();
  const copies = useOfflineOf(who);
  const items = useMemo(() => hereOf(copies), [copies]);
  const free = useFree(copies.length);
  // (the last one was taken off: the page stays while that can be undone)
  const [stays, setStays] = useState(items.length > 0);
  useEffect(() => {
    if (items.length) return setStays(true);
    const t = setTimeout(() => setStays(false), UNDO_MS);
    return () => clearTimeout(t);
  }, [items.length]);
  const why = useWhy(true);
  const [open, setOpen] = useState<HeroItem | null>(null);
  const [playing, setPlaying] = useState<{id: string; restart?: boolean} | null>(null);
  const shut = useCallback(() => setOpen(null), []);
  const stop = useCallback(() => {
    phoneNative.setOrientation('auto');
    setPlaying(null);
  }, []);
  // (Aurora is looked for all the while, AppRoot.tsx: it does not open over a film, and a page goes on in it)
  useEffect(() => {
    busy.current = !!playing;
    return () => void (busy.current = false);
  }, [busy, playing]);
  useEffect(() => {
    setStanding(open && who ? {who, item: open} : null);
    return () => setStanding(null);
  }, [open, who]);
  useEffect(() => onCopies(followPages), []); // (a page goes with its last copy, also now)
  const top = playing ? stop : open ? shut : null;
  useEffect(() => {
    if (!top) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => (top(), true));
    return () => sub.remove();
  }, [top]);
  const play = useCallback((c: Saved, restart?: boolean) => setPlaying({id: c.id, restart}), []);
  const next = useCallback((id: string) => setPlaying({id}), []);
  const press = useCallback((i: HeroItem) => setOpen(cardOf(i as HereItem)), []);
  const menu = useCallback((i: HeroItem) => menuHere(i as HereItem, play), [play]);
  // (what is left of the open one may still be on its way)
  if (!items.length && !stays && !(open && copies.some(c => titleIdOf(c) === open.id))) return <>{fallback}</>;
  // (loaded only when it is wanted: this page comes up at the start)
  const Film = playing && who ? (require('../screens/OfflinePlayer') as typeof import('../screens/OfflinePlayer')).OfflinePlayerView : null;
  // (what lies under another keeps its place)
  const under = (hidden: boolean) => ({style: hidden ? s.under : s.root, pointerEvents: hidden ? ('none' as const) : ('auto' as const), importantForAccessibility: hidden ? ('no-hide-descendants' as const) : ('auto' as const)});
  return (
    <View style={s.root}>
      <View {...under(!!open || !!Film)}>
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
              <Trouble left text={why ? stillPlays(why) : ''} uiId="saved.rest.retry" onAgain={onRetry} />
            </>
          }
        />
      </View>
      {open ? (
        <View style={StyleSheet.absoluteFill}>
          <View {...under(!!Film)}>
            <Page who={who} item={open} copies={copies} why={why} play={play} onBack={shut} foot={insets.bottom + 24} />
          </View>
        </View>
      ) : null}
      {Film ? (
        <View style={StyleSheet.absoluteFill}>
          <Film id={playing!.id} restart={playing!.restart} profileId={who} onBack={stop} onNext={next} orient={o => phoneNative.setOrientation(o)} />
        </View>
      ) : (
        <PhoneOverlays foot={insets.bottom} />
      )}
    </View>
  );
}
const wordsOf = (i: HeroItem) => (i as HereItem).mark;

/** One title's. It goes with its last copy. */
function Page({who, item, copies: all, why, play, onBack, foot}: {who: string | null; item: HeroItem; copies: Saved[]; why: Why; play: (c: Saved, restart?: boolean) => void; onBack: () => void; foot: number}) {
  const copies = useMemo(() => all.filter(c => titleIdOf(c) === item.id), [all, item.id]);
  const [picked, setPicked] = useState<number | null>(null);
  const here = useHere({on: true, who, copies, item, why, play, picked, onSeason: setPicked, foot});
  useEffect(() => {
    if (!copies.length) onBack();
  }, [copies.length, onBack]);
  // (the bar at the top asks the navigator for its Back)
  const nav = useMemo(() => ({canGoBack: () => true, goBack: onBack}), [onBack]);
  return <NavigationContext.Provider value={nav as never}>{here ? <Body {...here} /> : null}</NavigationContext.Provider>;
}

const s = StyleSheet.create({
  root: {flex: 1},
  under: {flex: 1, opacity: 0},
});
