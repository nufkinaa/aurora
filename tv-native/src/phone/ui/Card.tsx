// A title in a row or a grid: its picture, and at most one small word on it. A landscape one (what you
// are watching, an episode) has its name and one fact under it. Holding it opens the title's menu.
import React, {memo} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import Icon from './Icon';
import Pic, {posterArt, wideArt} from './Pic';
import Tap from './Tap';
import Track from './Track';
import {HeroItem} from '../../api';
import {phoneNative} from '../native';
import {colors, radius, ramp, size, type} from '../theme';

const NEW_FOR = 7 * 24 * 3600 * 1000;
type Extra = {newEpisode?: boolean; newEpisodeCount?: number; badge?: {text: string} | null};

const isEpisode = (i: HeroItem) => !!i.showId && i.type !== 'show';
export const isHere = (i: HeroItem) => !!i.inLibrary || (!!i.id && i.source !== 'stream' && !/^(torrent\||disc:|tt\d)/.test(String(i.id)));

/** What a card says about its title. */
export function cardWords(i: HeroItem, now = Date.now()) {
  const x = i as HeroItem & Extra;
  const p = i.upNext ? null : i.progress;
  const share = p && p.duration > 0 && !p.finished && p.position > 10 ? Math.min(1, p.position / p.duration) : null;
  const waiting = x.newEpisode ? Math.max(1, x.newEpisodeCount || 1) : 0;
  const isNew = !p && ((!!i.addedAt && now - i.addedAt < NEW_FOR) || !!i.hh?.unseen);
  return {
    name: i.showTitle || i.title || '',
    fact: [
      i.season != null && i.episode != null ? `S${i.season} E${i.episode}` : null,
      i.meta || (share !== null ? `${Math.max(1, Math.round((p!.duration - p!.position) / 60))} min left` : i.upNext ? 'Up next' : null),
    ]
      .filter(Boolean)
      .join(' · '),
    share,
    mark: x.badge?.text || (waiting > 1 ? `${waiting} new episodes` : waiting ? 'New episode' : isNew ? 'New' : null),
  };
}

/** The one small word on a picture. No word: a green tick, it is on the server. */
export const Mark = ({text}: {text?: string | null}) => (
  <View style={s.mark} pointerEvents="none">
    {text ? (
      <Text style={type.tiny} numberOfLines={1} allowFontScaling={false}>
        {text}
      </Text>
    ) : (
      <Icon name="check" size={15} color={colors.good} />
    )}
  </View>
);

type Props = {
  item: HeroItem;
  width: number;
  /** a landscape picture (an episode always has one) */
  wide?: boolean;
  /** a tick on what is on the server, where both kinds stand together */
  tick?: boolean;
  /** a line under the name of a poster; without it a poster has no words */
  words?: string | null;
  onPress: (i: HeroItem) => void;
  onMenu?: (i: HeroItem) => void;
};

function Card({item, width, wide, tick, words, onPress, onMenu}: Props) {
  const land = wide || isEpisode(item);
  const w = cardWords(item);
  const here = !!tick && !w.mark && w.share === null && isHere(item);
  const fact = words !== undefined ? words : w.fact;
  const menu = onMenu && (() => onMenu(item));
  return (
    <Tap
      uiId="card.open"
      give={0.975}
      hitSlop={0}
      accessibilityRole="button"
      accessibilityLabel={[w.name, fact, w.mark || (here ? 'on the server' : null)].filter(Boolean).join(', ')}
      accessibilityActions={menu ? MENU : undefined}
      onAccessibilityAction={menu}
      onPress={() => onPress(item)}
      onLongPress={
        menu &&
        (() => {
          phoneNative.haptic('long');
          menu();
        })
      }
      delayLongPress={420}
      style={{width}}>
      <View style={[s.pic, {height: Math.round(land ? (width * 9) / 16 : width * 1.5)}]}>
        <Pic from={land ? wideArt(item) : posterArt(item)} width={width} name={w.name} radius={radius.picture} />
        <View style={[s.rim, w.share !== null && s.foot]} pointerEvents="none" />
        {w.mark || here ? <Mark text={w.mark} /> : null}
        {w.share !== null ? <Track share={w.share} style={s.track} /> : null}
      </View>
      {land || words !== undefined ? (
        <View style={[s.words, land && !!menu && s.room]}>
          <Text style={type.name} numberOfLines={1}>
            {w.name}
          </Text>
          <Text style={[type.small, s.fact]} numberOfLines={1}>
            {fact || ' '}
          </Text>
          {land && menu ? (
            <Tap uiId="card.more" flat onPress={menu} hitSlop={2} importantForAccessibility="no" style={s.more}>
              <Icon name="more" size={20} color={colors.textFaint} />
            </Tap>
          ) : null}
        </View>
      ) : null}
    </Tap>
  );
}
export default memo(Card);

const MENU = [{name: 'longpress', label: 'More about it'}];

/** How wide cards are in a window: three posters and a piece of the fourth on a phone. */
const clamp = (min: number, v: number, max: number) => Math.round(Math.max(min, Math.min(max, v)));
export const cardWidth = (window: number, wide?: boolean) =>
  wide ? (window <= 760 ? Math.round(window * size.wide) : clamp(250, window * 0.235, 380)) : window <= 760 ? Math.round(window * size.poster) : clamp(128, window * 0.122, 200);

const s = StyleSheet.create({
  // (no clipping: a clip on every card costs every frame of a scroll; the picture rounds itself)
  pic: {borderRadius: radius.picture, backgroundColor: colors.picture},
  rim: {...StyleSheet.absoluteFill, borderRadius: radius.picture, borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)'},
  foot: {experimental_backgroundImage: ramp.cardFoot},
  track: {position: 'absolute', left: 12, right: 12, bottom: 11},
  mark: {position: 'absolute', left: 9, bottom: 9, maxWidth: '86%', height: 26, paddingHorizontal: 9, borderRadius: radius.mark, justifyContent: 'center', backgroundColor: 'rgba(9,8,18,0.82)'},
  words: {marginTop: 10},
  room: {paddingRight: 34},
  fact: {marginTop: -1},
  more: {position: 'absolute', right: -8, top: -6, width: size.tap, height: size.tap, alignItems: 'center', justifyContent: 'center', borderRadius: 12},
});
