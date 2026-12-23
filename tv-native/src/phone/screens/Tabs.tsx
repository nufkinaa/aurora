// The stack's first screen: the five places of the dock, side by side. A place is mounted the first time
// it is shown and then kept (its scroll, what was typed), frozen while another one is up. Back goes to
// Home first, and only Home leaves the app. What is out of sight is out of a screen reader's reach too.
import React, {useEffect, useState} from 'react';
import {BackHandler, StyleSheet, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import {Freeze} from 'react-freeze';
import {backOnTab, onTabSoon, setTab, SOON_MS, Tab, TABS, useTab} from '../tabs';
import {LOW_END} from '../lowEnd';

const SCREENS: Record<Tab, () => React.ComponentType> = {
  home: () => require('./Home').default,
  browse: () => require('./Search').default,
  list: () => require('./MyList').default,
  downloads: () => require('./Downloads').default,
  you: () => require('./You').default,
};

export default function Tabs() {
  const tab = useTab();
  const [opened, setOpened] = useState<Set<Tab>>(() => new Set([tab]));
  useEffect(() => {
    // a weak phone keeps Home and the tab on show; the others are let go when left
    setOpened(o => (LOW_END ? new Set<Tab>(['home', tab]) : o.has(tab) ? o : new Set([...o, tab])));
  }, [tab]);
  // (mounted under the finger; frozen again if it was not a press after all)
  const [soon, setSoon] = useState<Tab | null>(null);
  useEffect(() => onTabSoon(setSoon), []);
  useEffect(() => {
    if (!soon) return;
    setOpened(o => (o.has(soon) ? o : new Set([...o, soon])));
    const t = setTimeout(() => setSoon(null), SOON_MS);
    return () => clearTimeout(t);
  }, [soon]);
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
          <View key={t} collapsable={false} style={[StyleSheet.absoluteFill, !on && s.hidden]} pointerEvents={on ? 'auto' : 'none'} importantForAccessibility={on ? 'auto' : 'no-hide-descendants'} accessibilityElementsHidden={!on}>
            <Freeze freeze={!on && t !== soon}>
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
