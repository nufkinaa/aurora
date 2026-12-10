// The stack's first screen: the five tabs of the bottom bar, side by side.
// A tab is mounted the first time it is shown and then KEPT (its scroll, its
// typed search), hidden while another tab is up — the way an Android app's
// bottom navigation behaves. The hidden ones are frozen (react-native-screens'
// Freeze): no renders, no timers' re-renders, while they are out of sight.
// Two things an Android bottom navigation does (2026-12-11):
// - the system Back on a tab other than Home goes to Home first, and only Home
//   leaves the app (Android's "fixed start destination": before, Back on Movies
//   or Search closed Aurora);
// - a tab that is out of sight is out of TalkBack's and switch access's reach
//   too (its posters were still in the accessibility tree, unseen).
import React, {useEffect, useState} from 'react';
import {BackHandler, StyleSheet, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import {Freeze} from 'react-freeze';
import {setTab, Tab, TABS, useTab} from '../tabs';
import {backOnTab} from '../tabBack';
import {LOW_END} from '../lowEnd';

const SCREENS: Record<Tab, () => React.ComponentType> = {
  home: () => require('./Home').default,
  movies: () => require('./Browse').MoviesTab,
  shows: () => require('./Browse').ShowsTab,
  list: () => require('./MyList').default,
  search: () => require('./Search').default,
};

export default function Tabs() {
  const tab = useTab();
  const [opened, setOpened] = useState<Set<Tab>>(() => new Set([tab]));
  useEffect(() => {
    // a weak phone keeps Home and the tab on show; the others are let go when left
    setOpened(o => (LOW_END ? new Set<Tab>(['home', tab]) : o.has(tab) ? o : new Set([...o, tab])));
  }, [tab]);
  // Back: Home first (only while the tabs are the page on show - a pushed page handles its own Back)
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused || backOnTab(tab) !== 'home') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setTab('home');
      return true;
    });
    return () => sub.remove();
  }, [focused, tab]);
  return (
    <View style={s.root}>
      {TABS.filter(t => opened.has(t) || t === tab).map(t => {
        const C = SCREENS[t]();
        const on = t === tab;
        return (
          <View key={t} style={[StyleSheet.absoluteFill, !on && s.hidden]} pointerEvents={on ? 'auto' : 'none'} importantForAccessibility={on ? 'auto' : 'no-hide-descendants'} accessibilityElementsHidden={!on}>
            <Freeze freeze={!on}>
              <C />
            </Freeze>
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  hidden: {opacity: 0},
});
