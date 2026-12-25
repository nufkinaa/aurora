// The phone app's screens. The same route NAMES as the TV's (../navigation.tsx RootStackParamList), so every
// shared module that opens one (openItem.ts, the party client, the overlays) opens the phone's. The first,
// "Home", is the five places of the dock side by side (screens/Tabs.tsx); the others open over them.
// The night sky is the window's own background (PhoneActivity.kt): nothing here draws it, every screen is
// see-through, and one screen fades into the next over a sky that stands still.
import React, {useEffect, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {DefaultTheme, NavigationContainer} from '@react-navigation/native';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import type {RootStackParamList} from '../navigation';
import {navRef} from '../rootNav';
import {routeStarted} from '../routeTiming';
import {useApp} from '../AppContext';
import {useFirstStop} from '../useFirstStop';
import {frameScreen} from '../perfTier';
import Tabs from './screens/Tabs';
import {setTab} from './tabs';
import Dock from './ui/Dock';
import {useSides} from './ui/sides';
import {heldNow} from './player/held';
import TvBar from './remote/TvBar';
import {usePlayingTv} from './remote/controller';
import PhoneOverlays from './Overlays';
import {useLinks} from './links';
import {standing} from './offline/standing';
import {afterOfflinePlay} from './offline/lifecycle';
import OfflinePill from './offline/OfflinePill';
import {useAway} from './offline/reach';
import {trailScreen} from '../trail';
import {colors, motion} from './theme';

// The saved copy on screen (the offline player); leaving it, "Keep the next episode ready" (off
// unless turned on) looks whether an episode was just finished. Once per screen.
let lastPlayKey: string | null = null;
function onPlayRoute(r: {key: string; name: string; params?: object}) {
  const was = lastPlayKey;
  if (r.name !== 'Player' && r.name !== 'OfflinePlayer') {
    if (was && was.startsWith('OfflinePlayer|')) afterOfflinePlay();
    lastPlayKey = null;
    return;
  }
  if (r.name === 'OfflinePlayer' && was && was.startsWith('OfflinePlayer|') && was !== `OfflinePlayer|${r.key}`) afterOfflinePlay();
  lastPlayKey = `${r.name}|${r.key}`;
}

export type PhoneStackParamList = RootStackParamList & {
  Remote: undefined;
  OfflinePlayer: {id: string; restart?: boolean};
  PairTv: {code?: string | null} | undefined;
  Wrapped: undefined;
  // Choose together. `code`: from a QR, joined at once. `stage`: the cards are up, the dock is not
  GroupPick: {code?: string | null; stage?: boolean} | undefined;
  // `first`: somebody new's one page before their first Home
  Taste: {first?: boolean; stage?: boolean} | undefined;
};

const SCREENS = {
  Detail: () => require('./screens/Detail').default,
  Player: () => require('./screens/Player').default,
  Settings: () => require('./screens/Settings').default,
  Downloads: () => require('./screens/Downloads').default,
  Household: () => require('./screens/Household').default,
  Franchise: () => require('./screens/Franchise').default, // Watch in order
  Calendar: () => require('./screens/Calendar').default,
  Remote: () => require('./screens/Remote').default,
  Browse: () => require('./screens/Browse').default,
  Search: () => require('./screens/Search').SearchRoute,
  MyList: () => require('./screens/MyList').default,
  OfflinePlayer: () => require('./screens/OfflinePlayer').default,
  PairTv: () => require('./screens/PairTv').default,
  WhatsNew: () => require('./screens/WhatsNew').default,
  Taste: () => require('./screens/Taste').default,
  Wrapped: () => require('./screens/Wrapped').default,
  Pick: () => require('./screens/Pick').default,
  GroupPick: () => require('./screens/GroupPick').default,
} as const;

// evaluated one at a time after Home has had its first seconds (the TV's warmScreens)
function warm() {
  const todo = [SCREENS.Detail, SCREENS.Player, () => require('../playback/warm').warmPlayer(), SCREENS.Settings];
  let i = 0;
  let t: ReturnType<typeof setTimeout> | null = setTimeout(function next() {
    t = null;
    if (i >= todo.length) return;
    try {
      todo[i++]();
    } catch {}
    t = setTimeout(next, 700);
  }, 5000);
  return () => {
    if (t) clearTimeout(t);
  };
}

const Stack = createNativeStackNavigator<PhoneStackParamList>();
const navTheme = {...DefaultTheme, dark: true, colors: {...DefaultTheme.colors, background: 'transparent', card: 'transparent', text: colors.text}};
const full = () => ({statusBarHidden: true, navigationBarHidden: true, orientation: heldNow().wide ? 'landscape' : 'portrait'}) as const;
// no dock over these, nor anything that stands on it
const FILM = ['Player', 'OfflinePlayer'];
const NO_DOCK = [...FILM, 'Remote', 'Wrapped', 'PairTv'];
// they reach the glass themselves, and know where the camera is
const WHOLE = [...FILM, 'Remote', 'Wrapped', 'Pick'];

export default function PhoneNavigator() {
  useEffect(() => warm(), []);
  useLinks();
  const {profileId} = useApp();
  const first = useFirstStop(profileId);
  // (a page that was open without the server stays open, and Back is Downloads)
  const [stood] = useState(() => standing(profileId));
  useState(() => stood && setTab('downloads'));
  const [routes, setRoutes] = useState<string[]>(['Home']);
  const [stage, setStage] = useState(false);
  const {left, right} = useSides();
  const route = routes[routes.length - 1];
  const film = FILM.includes(route);
  const playing = usePlayingTv();
  const bare = stage || NO_DOCK.includes(route);
  const foot = !bare && route !== 'Pick'; // (a page that does not scroll keeps its foot for itself)
  const away = useAway(); // (out of reach the TV's bar would show an old picture of it, and its pause would do nothing)
  const tv = away || !foot ? null : playing;
  const arrived = () => {
    const r = navRef.getCurrentRoute();
    if (!r) return null;
    routeStarted(`phone:${r.name.toLowerCase()}`, r.key);
    frameScreen(r.name.toLowerCase());
    setStage(!!(r.params as {stage?: boolean} | undefined)?.stage);
    setRoutes((navRef.getRootState()?.routes || [r]).map(x => x.name));
    return r;
  };
  if (first === null) {
    const {Outline} = require('./screens/Home') as typeof import('./screens/Home');
    return <Outline />;
  }
  return (
    <View style={s.root}>
      <NavigationContainer
        initialState={first ? {routes: [{name: 'Taste', params: {first: true, stage: true}}]} : stood ? {routes: [{name: 'Home'}, {name: 'Detail', params: {item: stood, here: 'still'}}]} : undefined}
        ref={navRef as never}
        theme={navTheme}
        onReady={arrived}
        onStateChange={() => {
          const r = arrived();
          if (!r) return;
          trailScreen('phone', r);
          onPlayRoute(r);
        }}>
        <Stack.Navigator
          screenOptions={({route: r}) => ({
            headerShown: false,
            animation: 'fade',
            animationDuration: motion.screen,
            freezeOnBlur: true,
            contentStyle: WHOLE.includes(r.name) ? s.page : [s.page, {paddingLeft: left, paddingRight: right}],
            statusBarStyle: 'light',
            // every screen but the players follows the phone (and its rotation lock);
            // said in so many words, or leaving a landscape player kept the app landscape
            orientation: 'default',
          })}>
          <Stack.Screen name="Home" component={Tabs} />
          <Stack.Screen name="Detail" getComponent={SCREENS.Detail} />
          <Stack.Screen name="Settings" getComponent={SCREENS.Settings} />
          <Stack.Screen name="Downloads" getComponent={SCREENS.Downloads} />
          <Stack.Screen name="Household" getComponent={SCREENS.Household} />
          <Stack.Screen name="Franchise" getComponent={SCREENS.Franchise} />
          <Stack.Screen name="Calendar" getComponent={SCREENS.Calendar} />
          <Stack.Screen name="Remote" getComponent={SCREENS.Remote} />
          <Stack.Screen name="Browse" getComponent={SCREENS.Browse} />
          <Stack.Screen name="Search" getComponent={SCREENS.Search} />
          <Stack.Screen name="MyList" getComponent={SCREENS.MyList} />
          <Stack.Screen name="PairTv" getComponent={SCREENS.PairTv} />
          <Stack.Screen name="WhatsNew" getComponent={SCREENS.WhatsNew} />
          <Stack.Screen name="Taste" getComponent={SCREENS.Taste} />
          <Stack.Screen name="Wrapped" getComponent={SCREENS.Wrapped} />
          <Stack.Screen name="Pick" getComponent={SCREENS.Pick} />
          <Stack.Screen name="GroupPick" getComponent={SCREENS.GroupPick} />
          <Stack.Screen
            name="OfflinePlayer"
            getComponent={SCREENS.OfflinePlayer}
            options={full}
          />
          <Stack.Screen
            name="Player"
            getComponent={SCREENS.Player}
            options={full}
          />
        </Stack.Navigator>
      </NavigationContainer>
      {bare ? null : <Dock routes={routes} />}
      {tv ? <TvBar tv={tv} /> : null}
      {foot ? <OfflinePill route={route} /> : null}
      <PhoneOverlays film={film} />
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  page: {backgroundColor: 'transparent'},
});
