// The root of the phone app (index.phone.js registers it as "AuroraPhone"). Starting, signing in and every
// rule about who is in which profile are the TV app's own (../AppRoot.tsx); this file hands it the phone's
// screens and, once inside a profile, the places and the stack (navigation.tsx).
import React, {useEffect, useState} from 'react';
import {ActivityIndicator, AppState, Platform, StatusBar, StyleSheet, Text, TurboModuleRegistry, View} from 'react-native';
import {Metrics, SafeAreaProvider} from 'react-native-safe-area-context';
import AppRoot, {RootUi} from '../AppRoot';
import SessionWiring from '../SessionWiring';
import {useApp} from '../AppContext';
import Gate from './screens/Gate';
import SignIn from './screens/SignIn';
import NewPassword from './screens/NewPassword';
import PhoneNavigator from './navigation';
import Empty from './ui/Empty';
import {flushOfflineProgress} from './offline/store';
import {startOfflineLife} from './offline/lifecycle';
import {noLine} from './offline/reach';
import './remote/controller'; // the profile's TVs, heard from the first socket open
import {LOW_END} from './lowEnd';
import {checkOnStart} from './update/store';
import {deviceInfo} from '../perfTier';
import {setClock24} from '../when';
import {phoneNative} from './native';
import {colors, space, type} from './theme';

// one line for the device pass: which settings this phone runs with
console.log(`[phone] low-end: ${LOW_END ? 'yes' : 'no'} (${((deviceInfo()?.totalMem || 0) / 1024 ** 3).toFixed(1)} GB, Android ${Platform.Version})`);

setClock24(phoneNative.clock24());

// How far the system's bars reach in, asked for before the first page is made. (The provider draws nothing
// until it has been told, and by itself that takes a round trip through a busy start.)
const barsNow = (): Metrics | null => {
  try {
    const its = TurboModuleRegistry.get('RNCSafeAreaContext') as unknown as {getConstants?: () => {initialWindowMetrics?: Metrics | null}} | null;
    return its?.getConstants?.().initialWindowMetrics || null;
  } catch {
    return null;
  }
};
const Frame = ({children}: {children?: React.ReactNode}) => {
  const [bars] = useState(barsNow);
  return (
    <SafeAreaProvider initialMetrics={bars}>
      <StatusBar barStyle="light-content" />
      <View style={s.root}>{children}</View>
    </SafeAreaProvider>
  );
};

const Notice = ({title, detail, onAction}: {title: string; detail: string; onAction: () => void}) => (
  <View style={s.center}>
    <Empty title={title} text={detail} action={{label: 'Try again', onPress: onAction}} />
  </View>
);

function Main() {
  const {profileId} = useApp();
  useEffect(() => {
    // what was watched on a saved copy while the server could not hear it —
    // now, and each time the app comes back to the front (the server may be
    // reachable again: back home, Wi-Fi on)
    flushOfflineProgress();
    const fg = AppState.addEventListener('change', st => {
      if (st === 'active') flushOfflineProgress();
    });
    // a newer phone build on the server: the "Update ready" sheet, a few seconds in
    checkOnStart();
    // [offline-phone] saves carry on, this device's wishes are saved when ready, Keep the next
    // episode ready looks — for THIS profile only, from now until it is left
    const offline = profileId ? startOfflineLife(profileId) : () => {};
    return () => {
      fg.remove();
      offline();
    };
  }, [profileId]);
  return (
    <>
      <SessionWiring />
      <PhoneNavigator />
    </>
  );
}

const PHONE_UI: RootUi = {
  Frame,
  Loading: ({note}) => (
    // (Aurora's mark over it is the window's own, there before React is: PhoneActivity.kt knows this page by its name)
    <View nativeID="waiting" style={s.root}>
      <View style={s.wait}>
        <ActivityIndicator color={colors.textDim} />
        {/* the patient first launch (serverPick.ts): said once it is taking a while */}
        <Text style={[type.body, s.note, !note && s.hidden]} accessibilityLiveRegion="polite">
          {note || ' '}
        </Text>
      </View>
    </View>
  ),
  // no server at all: what is saved on this device plays (offline/OfflineHome.tsx); with nothing
  // saved, the notice
  Offline: ({onRetry, busy}) => {
    const OfflineHome = (require('./offline/OfflineHome') as typeof import('./offline/OfflineHome')).default;
    return (
      <OfflineHome
        onRetry={onRetry}
        busy={busy}
        fallback={<Notice title="Can't reach Aurora" detail="Neither nufurora.com nor the house server answers. Check your connection, then try again." onAction={onRetry} />}
      />
    );
  },
  Banned: ({reason, onRetry}) => (
    <Notice title="Access denied" detail={reason || 'This phone has been banned from this server.'} onAction={onRetry} />
  ),
  Gate,
  SignIn,
  NewPassword,
  Main,
  noLine,
};

export default function PhoneApp() {
  // A fresh start is never inside the player: let the phone turn again. Android keeps an
  // activity's last asked-for orientation across its process being killed, so a phone that
  // lost the app while a film played came back to "Can't reach Aurora" / Home stuck
  // sideways (Pixel 9 emulator, ui-phone 2026-11-10).
  useEffect(() => {
    phoneNative.setOrientation('auto');
  }, []);
  return <AppRoot ui={PHONE_UI} />;
}

const s = StyleSheet.create({
  root: {flex: 1},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.page * 2},
  // (the mark's foot is 42 under the middle)
  wait: {position: 'absolute', top: '50%', left: space.page * 2, right: space.page * 2, marginTop: 66, alignItems: 'center'},
  note: {marginTop: 14, textAlign: 'center'},
  hidden: {opacity: 0},
});
