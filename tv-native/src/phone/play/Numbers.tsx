// The year in numbers, for reading: every fact on its line. Where the show ends, and where it begins for
// somebody who wants less motion or has the screen read to them.
import React, {useMemo} from 'react';
import {ScrollView, StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {Look} from '../../play/wrapped/look';
import {AwardLine, Genre} from '../../play/wrapped/Pages';
import {day, Story} from '../../play/wrapped/story';
import {colors, radius, space, type} from '../theme';
import Btn from '../ui/Btn';
import Line from '../ui/Line';
import Pic from '../ui/Pic';
import Top, {useBarBottom, useTop} from '../ui/Top';
import {Part, partsOf, Year} from './yearWords';

const WIDEST = 620;
const APART = 40; // between two columns
type Props = {year: Year; of: number; story: Story; look: Look; onShow: () => void; onShare: () => void; busy: boolean};

export default function Numbers({year, of, story, look, onShow, onShare, busy}: Props) {
  const {width, height} = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const bar = useTop();
  const top = useBarBottom();
  const parts = useMemo(() => partsOf(year), [year]);
  const since = new Date(year.w.since || '');
  const wide = width > height;
  const title = `Your ${of} in numbers`;
  const side = space.page + Math.max(insets.left, insets.right);
  const column = wide ? (width - side * 2 - APART) / 2 : Math.min(WIDEST, width - side * 2);

  const part = (p: Part) => (
    <View key={p.id} style={s.part}>
      <Text style={[type.sheet, s.title]} accessibilityRole="header">
        {p.title}
      </Text>
      {p.id === 'genres'
        ? story.genres.map(g => (
            <View key={g.name} style={s.piece} accessible accessibilityLabel={`${g.name}, ${g.pct}`}>
              <Genre g={g} look={look} width={column} on calm />
            </View>
          ))
        : p.facts?.map((f, i) => {
            const last = i === p.facts!.length - 1;
            return p.id === 'most' ? (
              <View key={f.label} style={[s.most, last && s.last]} accessible accessibilityLabel={`${f.label}, ${f.value}`}>
                <View style={s.poster}>
                  <Pic from={[f.poster]} width={34} />
                </View>
                <Text style={[type.name, s.name]} numberOfLines={2}>
                  {f.label}
                </Text>
                <Text style={type.body}>{f.value}</Text>
              </View>
            ) : (
              <Line key={f.label} label={f.label} sub={f.note} value={f.value} last={last} />
            );
          })}
      {p.awards?.map(a => (
        <View key={a.id} style={s.piece} accessible>
          <AwardLine a={a} look={look} />
        </View>
      ))}
      {p.said?.map((t, i) => (
        <Text key={i} style={[type.body, s.said]}>
          {t}
        </Text>
      ))}
    </View>
  );
  const half = Math.ceil(parts.length / 2) - 1;

  return (
    <View style={s.fill} testID="wrapped.numbers">
      <ScrollView
        onScroll={bar.onScroll}
        scrollEventThrottle={32}
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{paddingTop: top + 6, paddingHorizontal: side, paddingBottom: insets.bottom + 48}}>
        <Text style={type.page} accessibilityRole="header">
          {title}
        </Text>
        {isNaN(since.getTime()) ? null : <Text style={[type.body, s.since]}>{`Since ${day(year.w.since)}, ${since.getFullYear()}`}</Text>}
        <View style={s.acts}>
          <Btn wide primary icon="play" label="Play the show" uiId="wrapped.story" onPress={onShow} />
          <Btn wide label="Share the picture" uiId="wrapped.share" busy={busy} onPress={onShare} />
        </View>
        {wide ? (
          <View style={s.two}>
            <View style={{width: column}}>{parts.slice(0, half).map(part)}</View>
            <View style={{width: column}}>{parts.slice(half).map(part)}</View>
          </View>
        ) : (
          <View style={{width: column}}>{parts.map(part)}</View>
        )}
      </ScrollView>
      <Top bar={bar} title={title} />
    </View>
  );
}

const s = StyleSheet.create({
  fill: {flex: 1},
  since: {marginTop: 4},
  acts: {flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 22, marginBottom: 36, maxWidth: WIDEST},
  two: {flexDirection: 'row', gap: APART},
  part: {marginBottom: 40},
  title: {marginBottom: 6},
  piece: {paddingVertical: 11},
  most: {flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 72, borderBottomWidth: 1, borderBottomColor: colors.line},
  last: {borderBottomWidth: 0},
  poster: {width: 34, height: 51, borderRadius: radius.mark, overflow: 'hidden', backgroundColor: colors.picture},
  name: {flex: 1},
  said: {color: colors.onPicture, paddingVertical: 7},
});
