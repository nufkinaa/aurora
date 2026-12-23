// A screen with nothing on it: the bare horizon, one sentence, one button. The button is not optional
// on a TV (without a focused view no key reaches the app), and it is where focus goes if it is lost.
import React, {useRef, useState} from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';
import Btn from './Btn';
import {trapped, useFocusFallback} from '../focus';
import theme from '../theme';

const {colors, spacing} = theme;
const ARC = require('../assets/arc.png');

export function Empty({
  message,
  detail,
  actionLabel,
  onAction,
  edgeLeft = true,
  claimFocus = true,
}: {
  message: string;
  // a second, quieter line
  detail?: string;
  actionLabel: string;
  onAction: () => void;
  // false on a screen without a rail
  edgeLeft?: boolean;
  // false: the button does not take focus as it appears (a panel beside it holds it)
  claimFocus?: boolean;
}) {
  const action = useRef(null);
  useFocusFallback(action);
  const [under] = useState(trapped);
  return (
    <View style={styles.wrap}>
      <Image source={ARC} style={styles.arc} fadeDuration={0} />
      <Text style={styles.message}>{message}</Text>
      {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      <View style={styles.action}>
        <Btn uiId="state.action" ref={action} label={actionLabel} hasTVPreferredFocus={claimFocus && !under} edgeLeft={edgeLeft} onPress={onAction} />
      </View>
    </View>
  );
}

/** Something did not load. `detail`: the server's own words, when it sent any. */
export const ErrorState = ({actionLabel = 'Try again', ...rest}: Omit<React.ComponentProps<typeof Empty>, 'actionLabel'> & {actionLabel?: string}) => (
  <Empty actionLabel={actionLabel} {...rest} />
);

const styles = StyleSheet.create({
  wrap: {alignItems: 'center', justifyContent: 'center', paddingVertical: 45, paddingHorizontal: spacing.pageX},
  arc: {width: 320, height: 40, marginBottom: 18},
  message: {color: colors.text, fontSize: 22, lineHeight: 28, fontWeight: '700', letterSpacing: -0.4, textAlign: 'center'},
  detail: {color: colors.textDim, fontSize: 16, lineHeight: 23, textAlign: 'center', marginTop: 6, maxWidth: 520},
  action: {marginTop: 20},
});
