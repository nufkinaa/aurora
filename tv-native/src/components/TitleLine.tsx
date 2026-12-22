// A title as a line: its small poster, its name, and one or two short lines under it. White while it
// holds focus. For lists where the words matter more than the picture (what comes out, what is on its way).
import React from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';
import Focusable from './Focusable';
import {artSrc, ImgSource} from '../api';
import theme from '../theme';

const {colors, radius} = theme;
const PAD = 6;
/** How tall a line with a picture this wide is. */
export const lineH = (picW: number) => picW * 1.5 + 2 * PAD;

export default function TitleLine({
  title,
  sub,
  detail,
  poster,
  picW = 60,
  width,
  share,
  titleLines = 2,
  edgeLeft,
  focus,
  label,
  uiId,
  onPress,
  onLongPress,
  onFocusChange,
  ref,
}: {
  title: string;
  sub?: string | null;
  detail?: string | null;
  poster?: string | null;
  picW?: number;
  // Fills what there is when absent.
  width?: number;
  // How far a job is, 0 to 1: a bar on the picture's foot.
  share?: number | null;
  titleLines?: number;
  edgeLeft?: boolean;
  focus?: boolean;
  label?: string;
  uiId?: string; // [analytics]
  onPress: () => void;
  onLongPress?: () => void;
  onFocusChange?: (focused: boolean) => void;
  ref?: React.Ref<unknown>;
}) {
  const art = artSrc(poster, picW).src;
  return (
    <View style={width ? {width} : styles.fill}>
      <Focusable
        ref={ref as never}
        noScale
        edgeLeft={edgeLeft}
        hasTVPreferredFocus={focus}
        uiId={uiId}
        accessibilityLabel={label || [title, sub, detail].filter(Boolean).join(', ')}
        onPress={onPress}
        onLongPress={onLongPress}
        onFocusChange={onFocusChange}
        style={[styles.line, {height: lineH(picW), paddingLeft: PAD + picW + 9}]}
        invert={ink => {
          const dim = {color: ink === colors.bg ? '#4b4960' : colors.textDim};
          return (
            <>
              <Text style={[styles.title, {color: ink}]} numberOfLines={titleLines}>
                {title}
              </Text>
              {sub ? (
                <Text style={[styles.sub, dim]} numberOfLines={detail ? 1 : 2}>
                  {sub}
                </Text>
              ) : null}
              {detail ? (
                <Text style={[styles.sub, dim]} numberOfLines={1}>
                  {detail}
                </Text>
              ) : null}
            </>
          );
        }}
      />
      <View style={[styles.pic, {width: picW, height: picW * 1.5}]} pointerEvents="none">
        {art ? <Image source={art as ImgSource} style={{width: picW, height: picW * 1.5}} fadeDuration={0} /> : null}
        {share != null ? (
          <View style={styles.bar}>
            <View style={[styles.done, {width: `${Math.round(Math.max(0.03, Math.min(1, share)) * 100)}%`}]} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {flex: 1, minWidth: 0},
  line: {justifyContent: 'center', gap: 2, paddingRight: 9, borderRadius: 14},
  title: {fontSize: 16, lineHeight: 21, fontWeight: '700'},
  sub: {fontSize: 14, lineHeight: 19, fontWeight: '500'},
  pic: {position: 'absolute', left: PAD, top: PAD, borderRadius: radius.s, overflow: 'hidden', backgroundColor: colors.picture},
  bar: {position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, backgroundColor: 'rgba(7,7,13,0.7)'},
  done: {height: 4, backgroundColor: colors.progress},
});
