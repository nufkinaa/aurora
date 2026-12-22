// Nothing here: a piece of the horizon, what is empty, what will come or what went wrong, and at most
// two ways on.
import React from 'react';
import {StyleProp, StyleSheet, Text, View, ViewStyle, useWindowDimensions} from 'react-native';
import Svg, {Defs, LinearGradient, Path, Stop} from 'react-native-svg';
import Btn from './Btn';
import {space, type} from '../theme';

type Act = {label: string; onPress: () => void; uiId?: string};
type Props = {
  title?: string;
  text?: string | null;
  action?: Act;
  other?: Act;
  /** in the horizon's place */
  picture?: React.ReactNode;
  /** one part of a page, not all of it: no horizon, less room */
  small?: boolean;
  style?: StyleProp<ViewStyle>;
};

const ARC_H = 46;
const Arc = ({w}: {w: number}) => (
  <Svg width={w} height={ARC_H}>
    <Defs>
      <LinearGradient id="fade" x1="0" y1="0" x2="1" y2="0">
        <Stop offset="0" stopColor="#e2deff" stopOpacity={0} />
        <Stop offset="0.5" stopColor="#e2deff" stopOpacity={0.42} />
        <Stop offset="1" stopColor="#e2deff" stopOpacity={0} />
      </LinearGradient>
    </Defs>
    <Path d={`M0 ${ARC_H}A${w / 2} ${ARC_H - 1} 0 0 1 ${w} ${ARC_H}`} stroke="url(#fade)" strokeWidth={1.5} fill="none" />
  </Svg>
);

export default function Empty({title, text, action, other, picture, small, style}: Props) {
  const {width, height} = useWindowDimensions();
  return (
    <View style={[s.root, {marginVertical: small ? 24 : height * 0.09}, style]}>
      {picture || small ? picture : <Arc w={Math.min(340, width * 0.78)} />}
      {title ? (
        <Text style={[type.sheet, s.center]} accessibilityRole="header">
          {title}
        </Text>
      ) : null}
      {text ? <Text style={[type.body, s.center]} textBreakStrategy="balanced">{text}</Text> : null}
      {action || other ? (
        <View style={s.acts}>
          {action ? <Btn primary {...action} /> : null}
          {other ? <Btn {...other} /> : null}
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  root: {alignItems: 'center', gap: 8, alignSelf: 'center', maxWidth: 440, paddingHorizontal: space.page},
  center: {textAlign: 'center'},
  acts: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10, marginTop: 14},
});
