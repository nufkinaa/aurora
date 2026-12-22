// A title as a line: its small poster, its name, and a line or two under it. Where the words matter more
// than the picture: what comes out, what is on its way, an episode that is on the phone.
import React from 'react';
import {StyleProp, StyleSheet, Text, View, ViewStyle} from 'react-native';
import Pic from './Pic';
import Tap from './Tap';
import Track from './Track';
import {colors, radius, type} from '../theme';

const W = 54;
type Props = {
  title: string;
  sub?: string | null;
  detail?: string | null;
  poster?: string | null;
  /** how far it is, 0 to 1 */
  share?: number | null;
  /** fills what there is when left out */
  width?: number;
  titleLines?: number;
  /** what else can be pressed, at its end */
  right?: React.ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  says?: string;
  uiId?: string;
  style?: StyleProp<ViewStyle>;
};

export default function TitleLine({title, sub, detail, poster, share, width, titleLines = 2, right, onPress, onLongPress, says, uiId, style}: Props) {
  return (
    <View style={[s.line, width ? {width} : null, style]}>
      <Tap
        uiId={uiId}
        give={0.985}
        disabled={!onPress && !onLongPress}
        onPress={onPress}
        onLongPress={onLongPress}
        accessibilityRole={onPress ? 'button' : undefined}
        accessibilityLabel={says || [title, sub, detail].filter(Boolean).join(', ')}
        style={s.go}>
        <View style={s.pic}>
          <Pic from={[poster]} width={W} radius={radius.mark} />
        </View>
        <View style={s.words}>
          <Text style={type.name} numberOfLines={titleLines}>
            {title}
          </Text>
          {sub ? (
            <Text style={[type.small, share !== undefined && s.news]} numberOfLines={2}>
              {sub}
            </Text>
          ) : null}
          {detail ? (
            <Text style={type.small} numberOfLines={1}>
              {detail}
            </Text>
          ) : null}
          {share != null ? <Track share={share} style={s.track} /> : null}
        </View>
      </Tap>
      {right}
    </View>
  );
}

const s = StyleSheet.create({
  line: {flexDirection: 'row', alignItems: 'center', gap: 12},
  go: {flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 13},
  pic: {width: W, height: W * 1.5, borderRadius: radius.mark, backgroundColor: colors.picture},
  words: {flex: 1, minWidth: 0},
  // (how far it is, is what one came to see)
  news: {color: colors.textDim},
  track: {marginTop: 8},
});
