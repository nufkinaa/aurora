// What sits under a floating top bar (TopBar, BackBar): a soft scrim under the
// status bar while the page is at its top, and the solid band once it scrolls.
import React from 'react';
import {StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

/** A soft dark band under the status bar, so the clock stays readable over whatever scrolls beneath it. */
export function StatusScrim() {
  const insets = useSafeAreaInsets();
  return <View pointerEvents="none" style={[s.scrim, {height: insets.top + 40}]} />;
}

/** The bar once the page has scrolled: the site's light scrim behind the floating pills
 *  (glass.css .nav.solid::after — the page colour at 0.82, fading out under them). The
 *  pills stay round glass; no solid app bar. */
export function BarBand() {
  const insets = useSafeAreaInsets();
  // (2026-12-11: the band holds its full strength down to the round buttons' foot - 44 under the
  // inset - and fades out BELOW them, over the next 50 dp. It used to be half gone by their middle:
  // a title page's white Play button slid under them as a bright grey bar, and a card's words read
  // through the Back button. Content fades out before it reaches a floating bar - Apple HIG Layout,
  // "scroll edge effect".)
  return <View pointerEvents="none" style={[s.band, {height: Math.max(10, insets.top) + 96}]} />;
}

const s = StyleSheet.create({
  scrim: {position: 'absolute', top: 0, left: 0, right: 0, zIndex: 9, experimental_backgroundImage: 'linear-gradient(180deg, rgba(7,8,17,0.78) 0%, rgba(7,8,17,0.45) 55%, rgba(7,8,17,0) 100%)'},
  band: {position: 'absolute', top: 0, left: 0, right: 0, zIndex: 9, experimental_backgroundImage: 'linear-gradient(180deg, rgba(7,8,17,0.96) 0%, rgba(7,8,17,0.93) 64%, rgba(7,8,17,0) 100%)'},
});
