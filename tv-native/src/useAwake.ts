// A page is looked at while it is on top and the app is in front. A TV that slept, or was in another app, comes
// back to the same page hours later: what a page reads as it is looked at is read again then, and what starts
// by itself for who is looking does not start behind another app or on a TV that is off.
import {useEffect, useState} from 'react';
import {AppState} from 'react-native';

export function useAwake(live: boolean): boolean {
  const [front, setFront] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setFront(s !== 'background'));
    return () => sub.remove();
  }, []);
  return live && front;
}
