// One title, large: what it is, and Play. The best match of a search.
import React, {useEffect, useState} from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';
import Btn from './Btn';
import Icon from './Icon';
import {api, artSrc, HeroItem, ImgSource, SearchEpisode} from '../api';
import {lyingPictures} from '../cardArt';
import {imdbOf, plainText} from '../leadWords';
import {listable} from '../myList';
import {openPeek} from '../overlay';
import {warmPlay} from '../playFrom';
import theme from '../theme';
import {Stands} from '../title/CopyWords';
import {cardStands} from '../title/formats';
import {useListed} from '../useListed';

const {colors, fontSize, radius, spacing} = theme;
const PIC_W = 300;
const PIC_H = 169;
export const LEAD_H = 222;

export default function Lead({
  item,
  episode,
  profileId,
  dim,
  playRef,
  onPlay,
  onFocusChange,
}: {
  item: HeroItem;
  episode?: SearchEpisode | null;
  profileId: string;
  // It answers the question before; the next answer is on its way.
  dim?: boolean;
  playRef?: React.Ref<unknown>;
  onPlay: () => void;
  // Of its buttons.
  onFocusChange?: (focused: boolean) => void;
}) {
  const id = imdbOf(item);
  const pictures = lyingPictures(item);
  const [bad, setBad] = useState(0);
  const art = artSrc(pictures[bad], PIC_W).src;

  const {listed, toggle} = useListed(profileId, item);

  const own = plainText(item.synopsis || (item as {overview?: string}).overview);
  const [story, setStory] = useState('');
  useEffect(() => {
    if (own || episode || !id) return;
    let live = true;
    api.discoverMeta(item.type === 'show' ? 'series' : 'movie', id).then(m => live && setStory(plainText(m.synopsis)), () => {});
    return () => {
      live = false;
    };
  }, [own, episode, id, item.type]);

  const playFocus = (on: boolean) => {
    onFocusChange?.(on);
    if (on) warmPlay(profileId, item, episode && {id: episode.play?.id});
  };
  const facts = [item.type === 'show' ? 'Show' : 'Movie', item.year].filter(Boolean).join(', ');
  return (
    <View collapsable={false} style={[styles.lead, dim && styles.dim]}>
      <View style={styles.pic}>{art ? <Image key={bad} source={art as ImgSource} style={styles.art} resizeMode="cover" fadeDuration={0} onError={() => setBad(n => Math.min(n + 1, pictures.length))} /> : null}</View>
      <View style={styles.words}>
        <Text style={styles.name} numberOfLines={2}>
          {item.title}
        </Text>
        {episode ? (
          <Text style={styles.facts} numberOfLines={1}>
            {[`Season ${episode.season}`, episode.episode ? `episode ${episode.episode}` : null, episode.title].filter(Boolean).join(', ')}
          </Text>
        ) : (
          <View style={styles.line}>
            {item.rating ? (
              <>
                <Icon name="star" size={15} color={colors.star} />
                <Text style={styles.score}>{item.rating}</Text>
              </>
            ) : null}
            <Text style={[styles.facts, styles.kind]} numberOfLines={1}>
              {facts}
            </Text>
            <Stands {...cardStands(item)} />
          </View>
        )}
        {!episode && (own || story) ? (
          <Text style={styles.story} numberOfLines={2}>
            {own || story}
          </Text>
        ) : null}
        <View style={styles.acts}>
          <Btn uiId="search.best.play" ref={playRef} primary icon="play" label="Play" edgeLeft holdLeft onPress={onPlay} onFocusChange={playFocus} />
          {listable(item) ? <Btn uiId="search.best.mylist" label="" icon={listed ? 'check' : 'plus'} onPress={toggle} onFocusChange={onFocusChange} /> : null}
          <Btn uiId="search.best.more" label="" icon="more" onPress={() => openPeek(item)} onFocusChange={onFocusChange} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  lead: {height: LEAD_H, flexDirection: 'row', alignItems: 'center', gap: 26, paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX, paddingBottom: 20},
  dim: {opacity: 0.35},
  pic: {width: PIC_W, height: PIC_H, borderRadius: radius.l, overflow: 'hidden', backgroundColor: colors.picture},
  art: {width: PIC_W, height: PIC_H},
  words: {flex: 1, minWidth: 0},
  name: {color: colors.text, fontSize: fontSize.title, lineHeight: 33, fontWeight: '700', letterSpacing: -0.6},
  line: {flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4},
  score: {color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '700', marginRight: 7},
  facts: {flexShrink: 1, color: colors.textDim, fontSize: 16, lineHeight: 22, fontWeight: '600'},
  kind: {marginRight: 11},
  story: {color: colors.textDim, fontSize: 15, lineHeight: 21, marginTop: 4},
  acts: {flexDirection: 'row', gap: 10, marginTop: 12},
});
