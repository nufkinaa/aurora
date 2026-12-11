// The phone app's screen stack. The same route NAMES as the TV's
// (navigation.tsx RootStackParamList), so every shared module that opens a
// screen — openItem.ts, the party client, the overlays — opens the phone's
// version of it. The first route, "Home", is the five tabs of the bottom bar
// (screens/Tabs.tsx); the rest are pushed over them with Android's own slide.
// Back, the gesture or the button, pops — predictive back included.
import React, {useEffect, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {DefaultTheme, NavigationContainer} from '@react-navigation/native';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import type {RootStackParamList} from '../navigation';
import {navRef} from '../rootNav';
import {routeStarted} from '../routeTiming';
import {dropWindowBackground, frameScreen, restoreWindowBackground} from '../perfTier';
import Tabs from './screens/Tabs';
import TabBar from './ui/TabBar';
import {setUnderMore} from './ui/whereAmI';
import {setTabBarShown} from './ui/tabBarShown';
import Sky from './ui/Sky';
import PhoneOverlays from './Overlays';
import {useLinks} from './links';
import {setPlayingOffline} from './offline/store';
import {afterOfflinePlay} from './offline/lifecycle';
import OfflinePill from './offline/OfflinePill';
import {trailScreen} from '../trail'; // [report trail]

// The saved copy on screen (the offline player); leaving it, "Keep the next episode ready" (off
// unless turned on) looks whether an episode was just finished. Once per screen.
let lastPlayKey: string | null = null;
function onPlayRoute(r: {key: string; name: string; params?: object}) {
  const p = (r.params || {}) as {id?: string};
  const was = lastPlayKey;
  setPlayingOffline(r.name === 'OfflinePlayer' ? p.id || null : null);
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
  OfflinePlayer: {id: string};
  PairTv: {code?: string | null} | undefined;
  EditProfile: undefined; // Settings → Edit profile & password
  TasteList: undefined; // Edit list (#/taste/list); Taste itself is the TV's route name
  Wrapped: undefined;
  GroupPick: {code?: string | null} | undefined; // "What do we watch tonight?" (a code from the TV's QR: joined at once)
};

const SCREENS = {
  Detail: () => require('./screens/Detail').default,
  Player: () => require('./screens/Player').default,
  Sources: () => require('./screens/Sources').default,
  Settings: () => require('./screens/Settings').default,
  Downloads: () => require('./screens/Downloads').default,
  Household: () => require('./screens/Household').default,
  Franchise: () => require('./screens/Franchise').default, // [franchise] Watch in order
  Calendar: () => require('./screens/Calendar').default,
  Remote: () => require('./screens/Remote').default,
  Browse: () => require('./screens/Browse').default,
  Search: () => require('./screens/Search').SearchRoute,
  MyList: () => require('./screens/MyList').default,
  OfflinePlayer: () => require('./screens/OfflinePlayer').default,
  PairTv: () => require('./screens/PairTv').default,
  EditProfile: () => require('./screens/EditProfile').default,
  WhatsNew: () => require('./screens/WhatsNew').default,
  Taste: () => require('./screens/Taste').default,
  TasteList: () => require('./screens/Taste').TasteList,
  Wrapped: () => require('./screens/Wrapped').default,
  Pick: () => require('./screens/Pick').default,
  GroupPick: () => require('./screens/GroupPick').default,
} as const;

// evaluated one at a time after Home has had its first seconds (the TV's warmScreens)
function warm() {
  const todo = [SCREENS.Detail, SCREENS.Player, SCREENS.Sources, SCREENS.Settings];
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
const navTheme = {...DefaultTheme, dark: true, colors: {...DefaultTheme.colors, background: 'transparent', card: 'transparent', text: '#f3f4f8'}};


// Once the sky is on screen the window's own background is a full-screen fill
// under an opaque picture: let it go (the TV's Ambient does the same), and put
// it back when the navigator leaves (the wall, sign-in).
const dropFill = () => requestAnimationFrame(dropWindowBackground);

export default function PhoneNavigator() {
  useEffect(() => warm(), []);
  useEffect(() => () => restoreWindowBackground(), []);
  useLinks();
  // the tab bar is drawn over every screen but the players and the remote
  const [route, setRoute] = useState('Home');
  return (
    <View style={s.root}>
      <Sky onDrawn={dropFill} />
      <NavigationContainer
        ref={navRef as never}
        theme={navTheme}
        onReady={() => {
          // (a fresh start of the app's screens — Children mode going on or off
          // remounts them, AppRoot — begins with the tab bar out)
          setTabBarShown(true);
          setUnderMore(navRef.getRootState()?.routes.map(x => x.name)); // a fresh stack: the tabs (ui/whereAmI.ts)
          const r = navRef.getCurrentRoute();
          if (r) routeStarted(`phone:${r.name.toLowerCase()}`, r.key);
          frameScreen((r?.name || 'home').toLowerCase());
          setRoute(r?.name || 'Home');
        }}
        onStateChange={() => {
          setTabBarShown(true); // a new page: the tab bar is out again
          const r = navRef.getCurrentRoute();
          if (!r) return;
          routeStarted(`phone:${r.name.toLowerCase()}`, r.key);
          frameScreen(r.name.toLowerCase());
          trailScreen('phone', r); // [report trail]
          setUnderMore(navRef.getRootState()?.routes.map(x => x.name)); // which word of the tab bar is lit (ui/whereAmI.ts)
          setRoute(r.name);
          onPlayRoute(r);
        }}>
        <Stack.Navigator
          screenOptions={{
            headerShown: false,
            animation: 'slide_from_right',
            freezeOnBlur: true,
            contentStyle: {backgroundColor: 'transparent'},
            statusBarTranslucent: true,
            statusBarStyle: 'light',
            navigationBarTranslucent: true,
            // every screen but the players follows the phone (and its rotation lock);
            // said in so many words, or leaving a landscape player kept the app landscape
            orientation: 'default',
          }}>
          <Stack.Screen name="Home" component={Tabs} />
          <Stack.Screen name="Detail" getComponent={SCREENS.Detail} />
          <Stack.Screen name="Sources" getComponent={SCREENS.Sources} />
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
          <Stack.Screen name="EditProfile" getComponent={SCREENS.EditProfile} />
          <Stack.Screen name="WhatsNew" getComponent={SCREENS.WhatsNew} />
          <Stack.Screen name="Taste" getComponent={SCREENS.Taste} />
          <Stack.Screen name="TasteList" getComponent={SCREENS.TasteList} />
          <Stack.Screen name="Wrapped" getComponent={SCREENS.Wrapped} />
          <Stack.Screen name="Pick" getComponent={SCREENS.Pick} />
          <Stack.Screen name="GroupPick" getComponent={SCREENS.GroupPick} />
          <Stack.Screen
            name="OfflinePlayer"
            getComponent={SCREENS.OfflinePlayer}
            options={{animation: 'fade', statusBarHidden: true, navigationBarHidden: true, orientation: 'landscape'}}
          />
          <Stack.Screen
            name="Player"
            getComponent={SCREENS.Player}
            options={{animation: 'fade', statusBarHidden: true, navigationBarHidden: true, orientation: 'landscape'}}
          />
        </Stack.Navigator>
      </NavigationContainer>
      {/* (the remote is full screen, as the site's: its own dock is at the foot) */}
      {route !== 'Player' && route !== 'OfflinePlayer' && route !== 'Remote' ? <TabBar /> : null}
      {/* [offline-phone] no connection: one calm line above the tab bar, leading to On this device */}
      <OfflinePill route={route} />
      <PhoneOverlays />
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
});
