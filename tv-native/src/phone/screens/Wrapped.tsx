// Aurora Wrapped: a person's year as a show (../play/Show.tsx), then as numbers (../play/Numbers.tsx), and a
// picture of it to share. The show comes first; with less motion or a screen reader the numbers do, and the
// show still plays from there, page by page.
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {AccessibilityInfo, BackHandler, StyleSheet, useWindowDimensions, View} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useApp} from '../../AppContext';
import {useInFront} from '../../play/anim';
import {phoneLook} from '../../play/wrapped/look';
import {yearOf} from '../../play/wrapped/story';
import {useYear} from '../../play/wrapped/useShow';
import {useRouteShown} from '../../useRouteShown';
import {goTab} from '../nav';
import type {PhoneStackParamList} from '../navigation';
import Card, {useCard} from '../play/Card';
import {cardOf} from '../play/yearWords';
import Numbers from '../play/Numbers';
import Show from '../play/Show';
import Empty from '../ui/Empty';
import Top from '../ui/Top';

/** Less motion, or a screen reader: nothing moves by itself. Null until the phone has said. */
const useStill = (): boolean | null => {
  const [still, setStill] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    const no = () => false;
    Promise.all([AccessibilityInfo.isReduceMotionEnabled().catch(no), AccessibilityInfo.isScreenReaderEnabled().catch(no)]).then(([calm, reader]) => live && setStill(calm || reader));
    return () => {
      live = false;
    };
  }, []);
  return still;
};

export default function Wrapped({navigation}: NativeStackScreenProps<PhoneStackParamList, 'Wrapped'>) {
  const {profileId} = useApp();
  const {width, height} = useWindowDimensions();
  const {top, bottom, left, right} = useSafeAreaInsets();
  const look = useMemo(() => phoneLook(width, height, top, bottom, Math.max(left, right)), [width, height, top, bottom, left, right]);
  const front = useInFront(navigation as never);
  const still = useStill();
  const {status, year, story, ask} = useYear(profileId, look.nights.wide);
  useRouteShown(status !== 'loading');
  const of = yearOf(new Date());
  const words = useMemo(() => year && cardOf(year, of), [year, of]);
  const {ref, send} = useCard(words, of);
  const [busy, setBusy] = useState(false);
  const share = async () => {
    setBusy(true);
    await send();
    setBusy(false);
  };
  // which of the two was asked for
  const [at, setAt] = useState<'show' | 'numbers' | null>(null);
  const numbers = useCallback(() => setAt('numbers'), []);
  // Back from a show that was opened from the numbers goes to the numbers
  useFocusEffect(
    useCallback(() => {
      if (at !== 'show') return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        numbers();
        return true;
      });
      return () => sub.remove();
    }, [at, numbers]),
  );

  if (status === 'failed' || (status === 'ok' && !story))
    return (
      <View style={s.middle}>
        {status === 'failed' ? (
          <Empty title="Can't reach Aurora" text="Check your connection, or give it a moment." action={{label: 'Try again', uiId: 'wrapped.retry', onPress: ask}} />
        ) : (
          <Empty title="Your sky is still dark" text="Watch a few things, and your year shows up here." action={{label: 'Find something', onPress: () => goTab('home')}} />
        )}
        <Top />
      </View>
    );
  if (still === null) return null;
  if (story && year && (at || (still ? 'numbers' : 'show')) === 'numbers')
    return (
      <>
        {/* the picture that is sent, out of sight */}
        <View style={s.away} importantForAccessibility="no-hide-descendants" pointerEvents="none">
          <Card ref={ref} words={words!} byHour={story.byHour} width={360} />
        </View>
        <Numbers year={year} of={of} story={story} look={look} busy={busy} onShare={share} onShow={() => setAt('show')} />
      </>
    );
  return <Show story={story} words={words} look={look} calm={still} front={front} card={ref} busy={busy} onShare={share} onNumbers={numbers} />;
}

const s = StyleSheet.create({
  middle: {flex: 1, justifyContent: 'center'},
  away: {position: 'absolute', left: -4000, top: 0},
});
