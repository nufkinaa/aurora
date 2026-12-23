// A poster to press, with something laid over it: for the few big pictures one chooses from. (A shelf's
// or a grid's card is Card.tsx, which native draws.)
import React, {useState} from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';
import Focusable from './Focusable';
import {artSrc} from '../api';
import theme from '../theme';

const {cardAura, colors, radius} = theme;
const AGAIN_MS = 1500; // (as a card: CardImageLadder.kt)

export default function Pic({title, uri, width, focus, edgeLeft, onPress, onLongPress, onFocusChange, children, label, uiId, ref}: {
  title: string;
  uri?: string | null;
  width: number;
  focus?: boolean;
  edgeLeft?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
  onFocusChange?: (focused: boolean) => void;
  // Over the picture.
  children?: React.ReactNode;
  // What is read out, when it is more than the title.
  label?: string;
  uiId?: string; // [analytics]
  ref?: React.Ref<unknown>;
}) {
  const src = artSrc(uri, width).src;
  // The address that did not come (the server was still fetching it): it is asked for once more.
  const [late, setLate] = useState('');
  const again = !!src && late === src.uri;
  return (
    <Focusable
      ref={ref as never}
      uiId={uiId}
      scaleTo={1.055}
      shadow={cardAura.shadow}
      hasTVPreferredFocus={focus}
      edgeLeft={edgeLeft}
      accessibilityLabel={label || title}
      onFocusChange={onFocusChange}
      onPress={onPress}
      onLongPress={onLongPress}
      style={[styles.pic, {width, height: Math.round(width * 1.5)}]}>
      {/* (the name stands under the picture until it is there) */}
      <Text style={styles.name} numberOfLines={4}>
        {title}
      </Text>
      {src ? (
        <Image
          source={again ? {...src, uri: `${src.uri}${src.uri.includes('?') ? '&' : '?'}r=1`} : src}
          style={styles.image}
          fadeDuration={0}
          onError={again ? undefined : () => setTimeout(setLate, AGAIN_MS, src.uri)}
        />
      ) : null}
      <View style={styles.rim} />
      {children ? <View style={StyleSheet.absoluteFill}>{children}</View> : null}
    </Focusable>
  );
}

const styles = StyleSheet.create({
  pic: {borderWidth: 0, borderRadius: radius.m, backgroundColor: colors.picture, justifyContent: 'center'},
  image: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: radius.m},
  rim: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: radius.m, borderWidth: 1, borderColor: colors.rim},
  name: {color: colors.textDim, fontSize: 15, lineHeight: 20, fontWeight: '600', textAlign: 'center', paddingHorizontal: 12},
});
