// Aurora TV: hands src/AppRoot.tsx the TV's screens. The rules of starting, signing in and out, and of
// what blocks (a new password, a ban) are there, shared with the phone app.
import {clearHomeScreen, noteAppRun} from './src/homeScreen';
import React from 'react';
import {Image, View, StatusBar, StyleSheet, Text} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {TvCanvas} from './src/canvas';
import ProfileGate from './src/screens/ProfileGate';
import SessionWiring from './src/SessionWiring';
import SignIn from './src/screens/SignIn';
import {Door} from './src/screens/door';
import {ErrorState} from './src/components/States';
import NewPassword from './src/screens/NewPassword';
import AppNavigator from './src/navigation';
import AppRoot, {RootUi} from './src/AppRoot';
import theme from './src/theme';

const ARC = require('./src/assets/arc.png');

const Frame = ({children}: {children?: React.ReactNode}) => (
  <SafeAreaProvider>
    <View style={styles.root}>
      <StatusBar hidden />
      <TvCanvas>{children}</TvCanvas>
    </View>
  </SafeAreaProvider>
);

const TV_UI: RootUi = {
  Frame,
  Loading: ({note}) => (
    <Door>
      <View style={styles.center}>
        <Image source={ARC} style={styles.arc} fadeDuration={0} />
        {/* (said once it is taking a while) */}
        <Text style={styles.note}>{note || ' '}</Text>
      </View>
    </Door>
  ),
  Offline: ({onRetry}) => (
    <Door>
      <View style={styles.center}>
        <ErrorState message="Aurora is out of reach" detail="Check that this TV is online. If it is, the server may be starting again: give it a moment." edgeLeft={false} onAction={onRetry} />
      </View>
    </Door>
  ),
  Banned: ({reason, onRetry}) => (
    <Door>
      <View style={styles.center}>
        <ErrorState message="This TV can't use Aurora" detail={reason || 'The admin has blocked it.'} edgeLeft={false} onAction={onRetry} />
      </View>
    </Door>
  ),
  Gate: ProfileGate,
  SignIn,
  NewPassword,
  Main: () => (
    <>
      <SessionWiring />
      <AppNavigator />
    </>
  ),
  // A new run of the root (a new Activity — Back from Home ends one but keeps
  // the process): the launcher link it was opened with is opened (homeScreen.ts).
  onRun: () => {
    noteAppRun();
  },
  // this profile's rows leave the TV's home screen with it
  onLeaveProfile: clearHomeScreen,
};

export default function App() {
  return <AppRoot ui={TV_UI} />;
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: theme.colors.bg},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  arc: {width: 320, height: 40},
  note: {marginTop: 18, color: theme.colors.textDim, fontSize: theme.fontSize.body},
});
