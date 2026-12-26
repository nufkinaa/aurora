// One title, large: its poster, what it is, and Play. The best match of a search, the next film of a
// franchise.
import React, {useEffect, useState} from 'react';
import {StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import Bone from './Bone';
import Btn from './Btn';
import {Fact, Facts} from './Hero';
import Pic, {posterArt} from './Pic';
import Tap from './Tap';
import {HeroItem, SearchEpisode} from '../../api';
import {listable} from '../../myList';
import {openPeek} from '../../overlay';
import {playWordFor} from '../../playFrom';
import {hereFacts} from '../../title/formats';
import {useListed} from '../../useListed';
import {colors, radius, space, type} from '../theme';

const PIC = 116;
type Ids = {play: string; list: string; more: string; open: string};
const SEARCH: Ids = {play: 'search.best.play', list: 'search.best.mylist', more: 'search.best.more', open: 'search.best.open'}; // uiId

type Props = {
  item: HeroItem;
  profileId: string;
  /** the one it is about */
  episode?: SearchEpisode | null;
  /** a line over the name */
  small?: string | null;
  onPlay: () => void;
  onOpen: () => void;
  ids?: Ids;
};

export default function Lead({item, profileId, episode, small, onPlay, onOpen, ids = SEARCH}: Props) {
  const {listed, toggle} = useListed(profileId, item);
  const large = useWindowDimensions().fontScale > 1.1;
  const [play, setPlay] = useState('Play');
  useEffect(() => {
    let on = true;
    setPlay('Play');
    if (!episode) playWordFor(profileId, item).then(w => on && setPlay(w));
    return () => {
      on = false;
    };
  }, [item, episode, profileId]);
  return (
    <View style={s.lead}>
      <Tap uiId={ids.open} accessibilityRole="button" accessibilityLabel={item.title} onPress={onOpen} onLongPress={() => openPeek(item)} style={s.pic}>
        <Pic from={posterArt(item)} width={PIC} name={item.title} radius={radius.picture} />
      </Tap>
      <View style={s.words}>
        {small ? <Text style={[type.small, s.small]}>{small}</Text> : null}
        <Text style={s.name} numberOfLines={3} accessibilityRole="header" onPress={onOpen}>
          {item.title}
        </Text>
        {episode ? (
          <View style={s.facts}>
            <Text style={type.name}>{[`Season ${episode.season}`, episode.episode ? `Episode ${episode.episode}` : null].filter(Boolean).join(', ')}</Text>
            {episode.title ? (
              <Text style={type.body} numberOfLines={2}>
                {episode.title}
              </Text>
            ) : null}
          </View>
        ) : (
          <View style={s.facts}>
            <Facts left of={[item.rating ? {score: item.rating} : null, item.type === 'show' ? 'Show' : 'Movie', item.year ? String(item.year) : null, ...hereFacts(item)].filter(Boolean) as Fact[]} />
          </View>
        )}
        <View style={s.acts}>
          <Btn primary small icon={large && play.length > 6 ? undefined : 'play'} label={play} uiId={ids.play} onPress={onPlay} style={s.play} />
          {listable(item) ? <Btn small icon={listed ? 'check' : 'plus'} says={listed ? 'Remove from My List' : 'Add to My List'} uiId={ids.list} onPress={toggle} style={s.square} /> : null}
          <Btn small icon="more" says="More" uiId={ids.more} onPress={() => openPeek(item)} style={s.square} />
        </View>
      </View>
    </View>
  );
}

/** Its shape, while the answer is on its way. */
export const BoneLead = () => (
  <View style={s.lead} importantForAccessibility="no-hide-descendants">
    <Bone w={PIC} h={PIC * 1.5} />
    <View style={s.words}>
      <Bone w="90%" h={28} r={8} />
      <Bone w="60%" h={18} r={7} style={s.gap} />
      <Bone w={122} h={46} r={radius.small} style={s.gap} />
    </View>
  </View>
);

const s = StyleSheet.create({
  lead: {flexDirection: 'row', alignItems: 'center', gap: 17, paddingHorizontal: space.page, paddingBottom: 24},
  pic: {width: PIC, height: PIC * 1.5, borderRadius: radius.picture, backgroundColor: colors.picture},
  words: {flex: 1, minWidth: 0},
  small: {color: colors.textDim, marginBottom: 5},
  name: {...type.sheet, fontSize: 23.2, lineHeight: 28, letterSpacing: -0.6},
  facts: {marginTop: 6, alignItems: 'flex-start'},
  // ("Resume S1 E3" has a line of its own)
  acts: {flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14},
  play: {minHeight: 46, paddingHorizontal: 14},
  square: {width: 46, minHeight: 46},
  gap: {marginTop: 14},
});
