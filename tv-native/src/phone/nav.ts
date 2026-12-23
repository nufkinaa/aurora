// The phone screens' navigation handle, typed the way the shared openItem.ts
// takes it (the stack's route names are the TV's — navigation.tsx).
import {StackActions, useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {RootStackParamList} from '../navigation';
import {navReady} from '../navLock';
import {navRef} from '../rootNav';
import {setTab, Tab} from './tabs';

type PNav = NativeStackNavigationProp<RootStackParamList, 'Home'>;
export const usePNav = () => useNavigation<PNav>();

// (`stage`: a page tells the dock with it that it has the whole screen; it was not opened with that)
const opened = (params?: object) => JSON.stringify({...params, stage: undefined});
/** This very page is on show. */
export const isOn = (name: string, params?: object) => {
  const on = navRef.getCurrentRoute();
  return on?.name === name && opened(on.params) === opened(params);
};
/** Opens a page, also those the TV's list does not name. A page that is on already is not opened over itself:
 *  on a slow phone a finger presses twice before anything has changed, and Back came to the same page again. */
export const pushPhone = (name: string, params?: object) => {
  if (!navRef.isReady() || isOn(name, params)) return;
  navReady(); // (the press it is timed from: routeTiming.ts)
  navRef.dispatch(StackActions.push(name, params));
};
export const replacePhone = (name: string, params?: object) => {
  if (navRef.isReady()) navRef.dispatch(StackActions.replace(name, params));
};
/** One of the places in the dock, whatever is open over it. */
export const goTab = (tab: Tab) => {
  if (navRef.isReady() && navRef.canGoBack()) navRef.dispatch(StackActions.popToTop());
  setTab(tab);
};
