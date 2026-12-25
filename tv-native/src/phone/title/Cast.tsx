// Who is in it, a row of faces. A press says who that is and what else they did.
import React, {memo} from 'react';
import {FlatList, Image, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import type {XrayPerson} from '../../api';
import {FADE_MS, LISTS} from '../lowEnd';
import {initials} from '../../initials';
import {artSrc} from '../ui/Pic';
import Tap from '../ui/Tap';
import {colors, radius, space, type} from '../theme';

// (at more than this "Christopher" is wider than his photo and breaks in two)
const NAME_WORD = 1.45;

function Photo({who, w}: {who: XrayPerson; w: number}) {
  const {src} = artSrc(who.photo, w);
  return (
    <View style={[s.pic, {width: w, height: Math.round(w * 1.25)}]} importantForAccessibility="no-hide-descendants">
      <Text style={[type.row, s.initials]} allowFontScaling={false}>
        {initials(who.name)}
      </Text>
      {src ? <Image source={src} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={FADE_MS} /> : null}
    </View>
  );
}

/** `onPress`: none, and they are only shown. */
function Cast({people, onPress}: {people: XrayPerson[]; onPress?: (p: XrayPerson) => void}) {
  const {width, fontScale} = useWindowDimensions();
  // (a long surname in large letters needs the room)
  const w = Math.round(Math.max(104, Math.min(138, width * 0.275)) * Math.min(1.3, Math.max(1, fontScale)));
  if (!people.length) return null;
  return (
    <View style={s.row}>
      <Text style={[type.row, s.title]} accessibilityRole="header">
        Cast
      </Text>
      <FlatList
        horizontal
        data={people}
        keyExtractor={(p, i) => `${p.id || p.name}${i}`}
        renderItem={({item: p}) => (
          <Tap uiId="detail.xray" hitSlop={0} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined} accessibilityLabel={[p.name, p.role].filter(Boolean).join(', ')} onPress={() => onPress?.(p)} style={{width: w}}>
            <Photo who={p} w={w} />
            <Text style={[type.name, s.name]} numberOfLines={2} maxFontSizeMultiplier={NAME_WORD}>
              {p.name}
            </Text>
            {p.role ? (
              <Text style={type.small} numberOfLines={1}>
                {p.role}
              </Text>
            ) : null}
          </Tap>
        )}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.cards}
        initialNumToRender={LISTS.shelfInitial}
        windowSize={LISTS.shelfWindow}
        overScrollMode="never"
      />
    </View>
  );
}
export default memo(Cast);

const s = StyleSheet.create({
  row: {marginBottom: space.row},
  title: {paddingHorizontal: space.page, marginBottom: 12},
  cards: {paddingHorizontal: space.page, gap: space.gap},
  pic: {borderRadius: radius.picture, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: colors.picture},
  initials: {color: colors.textFaint, fontSize: 24, lineHeight: 30},
  name: {fontSize: 15.6, lineHeight: 20, marginTop: 9},
});
