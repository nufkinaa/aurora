// One copy in words, on the TV and on the phone: its name, its picture and sound as tags, and the rest as small
// words with icons. How many share it is green, yellow or red. (The website's title/versions.js `about`.)
import React from 'react';
import {StyleProp, StyleSheet, Text, View, ViewStyle} from 'react-native';
import type {Copy, Stream} from '../api';
import Icon from '../components/Icon';
import {colors, onPicture} from '../theme';
import {copyFacts, HERE, sharpOf, Tag, tagsOf} from './formats';

// (what lies on the white of a focused line needs darker ones)
const SAID = {sharp: colors.text, pic: colors.star, snd: '#c0b6ff', many: colors.good, some: '#ffd84d', few: colors.bad};
const LIT = {sharp: colors.bg, pic: '#7a5300', snd: '#5a3fc0', many: '#0a7a4b', some: '#7d6000', few: '#b3202f'};
const EDGE = {sharp: 'rgba(226,222,255,0.42)', pic: 'rgba(255,211,122,0.5)', snd: 'rgba(157,140,255,0.6)'};

export const Tags = React.memo(function Tags({of, lit, over, style}: {of: Tag[]; /** on white */ lit?: boolean; /** over a picture */ over?: boolean; style?: StyleProp<ViewStyle>}) {
  if (!of.length) return null;
  return (
    <View style={[styles.tags, style]}>
      {of.map(({words, kind}) => (
        <Text key={words} style={[styles.tag, {color: (lit ? LIT : SAID)[kind], borderColor: lit ? LIT[kind] : EDGE[kind]}, over && styles.over]} allowFontScaling={false}>
          {words}
        </Text>
      ))}
    </View>
  );
});

/** "On the server", with the mark a poster of one that is here wears. */
export const HereMark = ({words = HERE}: {words?: string}) => (
  <View style={styles.here}>
    <Icon name="play" size={18} color={colors.good} />
    <Text style={styles.hereWords}>{words}</Text>
  </View>
);

/** Is it on the server, and what is it: one line, over a picture (`standing` in formats.ts). */
export const Stands = ({here, words, tags, style, children}: {here: boolean; words: string; tags: Tag[]; style?: StyleProp<ViewStyle>; children?: React.ReactNode}) => (
  <View style={[styles.stands, style]}>
    {here ? <HereMark words={words} /> : <Text style={[styles.hereWords, styles.notHere]}>{words}</Text>}
    {tags.length ? (
      <View style={styles.standTags}>
        {here ? null : <Text style={[styles.hereWords, styles.upTo]}>up to</Text>}
        <Tags of={tags} over />
        {children}
      </View>
    ) : (
      children
    )}
  </View>
);

type Props = {
  copy: Partial<Stream> & Partial<Copy>;
  name?: string | null;
  /** the one Aurora would take */
  best?: boolean;
  file?: string | null;
  warn?: string | null;
  /** the warning is one to heed */
  bad?: boolean;
  lit?: boolean;
  children?: React.ReactNode;
};
/** How sharp it is stands in front, the same width on every line: a list is read down it. */
export default function CopyWords({copy, name, best, file, warn, bad, lit, children}: Props) {
  const ink = lit ? colors.bg : colors.text;
  const dim = lit ? '#4b4960' : colors.textDim;
  const tone = lit ? LIT : SAID;
  return (
    <>
      <Text style={[styles.sharp, {color: ink}]}>{sharpOf(copy) || '?'}</Text>
      <View style={styles.what}>
        {name ? (
          <View style={styles.name}>
            {best ? <Icon name="star" size={15} color={tone.pic} /> : null}
            <Text style={[styles.nameWords, {color: ink}]} numberOfLines={1}>
              {name}
            </Text>
          </View>
        ) : null}
        <Tags of={tagsOf(copy, false)} lit={lit} />
        <View style={styles.facts}>
          {copyFacts(copy).map(f => {
            const color = f.tone ? tone[f.tone] : dim;
            return (
              <View key={f.icon} style={styles.fact}>
                <Icon name={f.icon} size={16} color={color} />
                <Text style={[styles.factWords, {color}, !!f.tone && styles.strong]}>{f.words}</Text>
              </View>
            );
          })}
        </View>
        {file ? (
          <Text style={[styles.file, {color: lit ? dim : colors.textFaint}]} numberOfLines={2}>
            {file}
          </Text>
        ) : null}
        {warn ? (
          <View style={styles.fact}>
            <Icon name="warning" size={15} color={bad ? tone.few : dim} />
            <Text style={[styles.factWords, styles.warn, {color: bad ? tone.few : dim}]}>{warn}</Text>
          </View>
        ) : null}
      </View>
      {children}
    </>
  );
}

const styles = StyleSheet.create({
  tags: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 7},
  tag: {paddingHorizontal: 6, borderWidth: 1.5, borderRadius: 6, fontSize: 12.5, lineHeight: 18, fontWeight: '700'},
  // (its words stay readable on a bright spot of the picture)
  over: {backgroundColor: 'rgba(6,5,16,0.42)'},
  here: {flexDirection: 'row', alignItems: 'center', gap: 6},
  hereWords: {...onPicture, color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '600'},
  notHere: {color: '#dcdaea'},
  upTo: {color: colors.textDim},
  stands: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 14, rowGap: 6},
  standTags: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 7},
  sharp: {width: 60, fontSize: 18, lineHeight: 24, fontWeight: '800', letterSpacing: -0.3},
  what: {flex: 1, minWidth: 0, gap: 6},
  name: {flexDirection: 'row', alignItems: 'center', gap: 6},
  nameWords: {flexShrink: 1, fontSize: 17, lineHeight: 23, fontWeight: '700'},
  facts: {flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 3},
  fact: {flexDirection: 'row', alignItems: 'center', gap: 6},
  factWords: {fontSize: 14.5, lineHeight: 20, fontWeight: '500'},
  strong: {fontWeight: '700'},
  file: {fontSize: 13, lineHeight: 18, writingDirection: 'ltr'},
  warn: {flex: 1},
});
