// The authenticated app's screen stack. Mounted only once a profile is chosen
// (App.tsx owns the setup/gate flow outside the navigator). Android TV's
// hardware Back pops this stack automatically via react-navigation.
import React, {useEffect} from 'react';
import {View, StyleSheet} from 'react-native';
import {DefaultTheme, NavigationContainer} from '@react-navigation/native';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import Home from './screens/Home';
import Night from './components/Night';
import Overlays from './components/Overlays';
import {HeroItem, TorrentPlayItem} from './api';
import {navRef} from './rootNav';
import {routeStarted} from './routeTiming';
import {frameScreen} from './perfTier';
import {focusJustMoved} from './focus';
import {wireVoiceKey} from './voiceKey';
import {trailScreen} from './trail'; // [report trail]
import {useApp} from './AppContext';
import {useFirstStop} from './useFirstStop';

// EVERY SCREEN BUT HOME IS LOADED WHEN IT IS FIRST WANTED.
//
// Metro inlines requires (@react-native/metro-config: inlineRequires), so an
// `import Player from './playback/Player'` is only evaluated where `Player` is
// first READ — and `component={Player}` read all eleven in this navigator's
// first render: the 4,000-line player, the title page, react-native-video's
// JS, every StyleSheet, all before Home's first frame. `getComponent` is read
// by the navigator only when a route of that name is rendered, so each module
// is now evaluated on the first visit to its screen (the require is cached:
// the same component every time after).
//
// So that the first visit does not pay for it either, they are also evaluated
// one at a time once Home has been up a few seconds — and only while the
// remote is at rest, because evaluating a module is tens of milliseconds of
// JS that must not sit in front of a keypress (`warmScreens`, below). A
// screen opened before its turn is simply evaluated then, as part of opening.
//
// In the order they are likely to be wanted.
const SCREENS = {
  Detail: () => require('./screens/Detail').default,
  Player: () => require('./playback/Player').default,
  Browse: () => require('./screens/Browse').default,
  Search: () => require('./screens/Search').default,
  MyList: () => require('./screens/MyList').default,
  Settings: () => require('./screens/Settings').default,
  Watched: () => require('./screens/Watched').default,
  Downloads: () => require('./screens/Downloads').default,
  Pick: () => require('./screens/Pick').default,
  WhatsNew: () => require('./screens/WhatsNew').default,
  Sources: () => require('./screens/Sources').default,
  Taste: () => require('./screens/Taste').default,
  Wrapped: () => require('./screens/Wrapped').default,
  Household: () => require('./screens/Household').default, // [household] Show all recommended
  GroupPick: () => require('./screens/GroupPick').default, // [group-pick] What do we watch tonight?
  Franchise: () => require('./screens/Franchise').default, // [franchise] Watch in order
  Calendar: () => require('./screens/Calendar').default, // the rail's Calendar
  ChildMode: () => require('./screens/ChildMode').default, // Children mode: the account's own switch (childMode.ts)
} as const;

const WARM_FIRST_MS = 6000; // after Home's own first seconds (its rows, its pictures, the trailer lookup)
const WARM_GAP_MS = 600;
const WARM_IDLE_MS = 1500; // "the remote is at rest": no focus move for this long
function warmScreens() {
  const todo = Object.values(SCREENS);
  let i = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const next = () => {
    timer = null;
    if (i >= todo.length) return;
    if (focusJustMoved(WARM_IDLE_MS)) {
      timer = setTimeout(next, 1000);
      return;
    }
    try {
      todo[i++]();
    } catch {}
    timer = setTimeout(next, WARM_GAP_MS);
  };
  timer = setTimeout(next, WARM_FIRST_MS);
  return () => {
    if (timer) clearTimeout(timer);
  };
}

export type RootStackParamList = {
  Home: undefined;
  Browse: {kind: 'movie' | 'show'};
  MyList: undefined;
  Settings: undefined;
  // `voice`: opened by the remote's search / voice key — listening at once;
  // `q`: opened by the TV's own search with these words (voiceKey.ts)
  Search: {voice?: boolean; q?: string} | undefined;
  WhatsNew: undefined;
  Pick: undefined;
  Downloads: undefined;
  // `first`: somebody new's one page before their first Home (useFirstStop.ts)
  Taste: {first?: boolean} | undefined;
  Wrapped: undefined;
  // [household] "From people you know" — Show all (`tab`: which one opens)
  Household: {tab?: 'forYou' | 'sent'} | undefined;
  // [group-pick] "What do we watch tonight?" — `code`: join that session as the room's screen
  GroupPick: {code?: string} | undefined;
  // the Calendar (calendar.ts): what is coming up and just out for this person's list
  Calendar: undefined;
  // Children mode (childMode.ts): turn it on, change who is watching, leave it
  ChildMode: undefined;
  // Settings: what you've watched
  Watched: undefined;
  // `play`: the page presses its own Play once it knows what that means (Home's
  // hero — one press from the sofa to the film; playBest.ts autoPlayStep).
  // [franchise] `save`: the page presses its own Save & watch once, for a film
  // not on the server, when it knows the best source (the franchise page's or
  // the end card's Save & watch, carried over — franchiseRules.ts autoSaveStep).
  Detail: {item: HeroItem; play?: boolean; save?: boolean};
  // [franchise] a franchise's titles in order (Watch in order)
  Franchise: {id: string; name?: string};
  Sources: {
    type: 'movie' | 'series';
    imdbId: string;
    title: string;
    year?: number | null;
    season?: number | null;
    episode?: number | null;
    // The title's runtime, so the play item can give the player a real total
    // length for a file that is still downloading.
    runtime?: string | number | null;
    // The poster, carried only so a torrent play-item can save a Continue
    // Watching card that isn't blank (see TorrentPlayItem's card metadata).
    poster?: string | null;
  };
  // `stream` is set for torrent playback (built by the Sources screen); library
  // items pass only id + title and the player fetches /api/item.
  // `restart` is the site's `?restart=1`: play from 0 and ignore the saved
  // position (Detail's "Start over").
  // `party` is a watch-party code to join once the player is up.
  // `epTitle` is the episode's real name from the page that launched it (the
  // library record may only know "Episode 1").
  // `autoRun`: how many episodes in a row have started BY THEMSELVES (Up
  // next's countdown ran out) up to and including this one — what "Still
  // watching?" counts (playerRules.ts). Absent = a person opened it.
  // [phone-remote] `remote`: opened by "Play on TV" — where to start (`position`, s) and the
  // remote's subtitle / audio language ('off' | a code; absent = the TV's own default);
  // remote/playItem.ts makes it, Player.tsx applies it. [/phone-remote]
  Player: {id: string; title: string; epTitle?: string; stream?: TorrentPlayItem; restart?: boolean; party?: string; autoRun?: number; remote?: {position?: number; subLang?: string | null; audioLang?: string | null}};
};

const Stack = createNativeStackNavigator<RootStackParamList>();

// TRANSPARENT, not the page colour: the ambient canvas is mounted once behind
// the whole navigator (below), and an opaque screen background would hide it.
const navTheme = {
  ...DefaultTheme,
  colors: {...DefaultTheme.colors, background: 'transparent'},
};

export default function AppNavigator() {
  useEffect(() => warmScreens(), []);
  // the remote's search / voice key opens Search, listening (voiceKey.ts)
  useEffect(() => wireVoiceKey(), []);
  const first = useFirstStop(useApp().profileId);
  if (first === null) return <Night />;
  return (
    <View style={styles.root}>
      <Night />
      <NavigationContainer
        ref={navRef}
        theme={navTheme}
        initialState={first ? {routes: [{name: 'Taste', params: {first: true}}]} : undefined}
        // The frame monitor (perfTier.ts) tags what it counts with the screen
        // on show.
        onReady={() => {
          const r = navRef.getCurrentRoute();
          if (r) routeStarted(`tv:${r.name.toLowerCase()}`, r.key);
          frameScreen((r?.name || 'home').toLowerCase());
        }}
        // Usage stats: which screen was opened, and HOW LONG IT TOOK TO SHOW
        // ITS CONTENT — routeTiming.ts starts the clock here and the screen
        // stops it when its content is on (the website's `route` event). This
        // used to send the time spent on the PREVIOUS screen under the new
        // screen's name, which the admin page read as a load time (audit X5).
        onStateChange={() => {
          const r = navRef.getCurrentRoute();
          if (!r) return;
          const p = r.params as {kind?: string} | undefined;
          const name = r.name === 'Browse' && p?.kind ? `${r.name}/${p.kind}` : r.name;
          routeStarted(`tv:${name.toLowerCase()}`, r.key);
          frameScreen(r.name.toLowerCase());
          trailScreen('tv', r); // [report trail]
        }}>
        <Stack.Navigator
        // freezeOnBlur: screens buried in the stack stop re-rendering entirely,
        // so none of their timers/effects steal JS-thread time from the screen
        // the user is actually on.
        screenOptions={{
          headerShown: false,
          animation: 'fade',
          animationDuration: 260,
          freezeOnBlur: true,
          contentStyle: {backgroundColor: 'transparent'},
        }}>
        <Stack.Screen name="Home" component={Home} />
        <Stack.Screen name="Browse" getComponent={SCREENS.Browse} />
        <Stack.Screen name="MyList" getComponent={SCREENS.MyList} />
        <Stack.Screen name="Settings" getComponent={SCREENS.Settings} />
        <Stack.Screen name="Watched" getComponent={SCREENS.Watched} />
        <Stack.Screen name="Search" getComponent={SCREENS.Search} />
        <Stack.Screen name="WhatsNew" getComponent={SCREENS.WhatsNew} />
        <Stack.Screen name="Pick" getComponent={SCREENS.Pick} />
        <Stack.Screen name="Downloads" getComponent={SCREENS.Downloads} />
        <Stack.Screen name="Detail" getComponent={SCREENS.Detail} />
        <Stack.Screen name="Sources" getComponent={SCREENS.Sources} />
        <Stack.Screen name="Taste" getComponent={SCREENS.Taste} />
        <Stack.Screen name="Wrapped" getComponent={SCREENS.Wrapped} />
        <Stack.Screen name="Household" getComponent={SCREENS.Household} />
        <Stack.Screen name="GroupPick" getComponent={SCREENS.GroupPick} />
        <Stack.Screen name="Franchise" getComponent={SCREENS.Franchise} />
        <Stack.Screen name="Calendar" getComponent={SCREENS.Calendar} />
        <Stack.Screen name="ChildMode" getComponent={SCREENS.ChildMode} />
        {/* No fade for the player: cross-fading a video surface is expensive
            on a TV GPU and reads as a flicker rather than a transition. */}
        <Stack.Screen name="Player" getComponent={SCREENS.Player} options={{animation: 'none'}} />
        </Stack.Navigator>
      </NavigationContainer>
      {/* Toasts and the one app-wide sheet, above every screen. */}
      <Overlays />
    </View>
  );
}

const styles = StyleSheet.create({
  // No page colour here: Night (below everything) paints it until its
  // opaque canvas has drawn, and nothing after that — a full-screen fill
  // under an opaque picture was one more layer of overdraw on every frame.
  root: {flex: 1},
});
