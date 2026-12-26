// A title in a row or a grid: its picture, and at most one small word on it. A landscape one (what you
// are watching, an episode) has its name and one fact under it. Holding it opens the title's menu.
import React, {memo} from 'react';
import {StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import Icon from './Icon';
import Pic, {posterArt, wideArt} from './Pic';
import Tap from './Tap';
import Track from './Track';
import {HeroItem} from '../../api';
import Ends from '../../components/Ends';
import {goingWords} from '../../leadWords';
import {HERE, isHere} from '../../title/formats';
import {lengthWords} from '../../when';
import {phoneNative} from '../native';
import {useRests} from '../offline/reach';
import {colors, radius, ramp, size, type} from '../theme';
import {fingerOff, fingerOn} from '../touch';

/** How high the words of a card of Continue Watching are: its name and two lines under it. */
export const GOING_WORDS = 10 + 24 + 20 + 20;
const NEW_FOR = 7 * 24 * 3600 * 1000;
type Extra = {newEpisode?: boolean; newEpisodeCount?: number; badge?: {text: string} | null};

const isEpisode = (i: HeroItem) => !!i.showId && i.type !== 'show';
/** What a card says about its title. */
function cardWords(i: HeroItem, now = Date.now()) {
  const x = i as HeroItem & Extra;
  const p = i.upNext ? null : i.progress;
  const share = p && p.duration > 0 && !p.finished && p.position > 10 ? Math.min(1, p.position / p.duration) : null;
  const waiting = x.newEpisode ? Math.max(1, x.newEpisodeCount || 1) : 0;
  const isNew = !p && ((!!i.addedAt && now - i.addedAt < NEW_FOR) || !!i.hh?.unseen);
  return {
    name: i.showTitle || i.title || '',
    fact: [
      i.season != null && i.episode != null ? `S${i.season} E${i.episode}` : null,
      i.meta || (share !== null ? `${lengthWords(p!.duration - p!.position)} left` : i.upNext ? 'Up next' : null),
    ]
      .filter(Boolean)
      .join(' · '),
    share,
    mark: x.badge?.text || (waiting > 1 ? `${waiting} new episodes` : waiting ? 'New episode' : isNew ? 'New' : null),
  };
}

/** The one small word on a picture. */
const Mark = ({text}: {text: string}) => (
  <View style={s.mark} pointerEvents="none">
    <Text style={type.tiny} numberOfLines={1} allowFontScaling={false}>
      {text}
    </Text>
  </View>
);

/** When it would be over; in very large letters there is no room for a whole time, and half of one is wrong. */
const Until = ({seconds}: {seconds: number}) =>
  useWindowDimensions().fontScale > 1.4 ? null : (
    <>
      {'\u2002'}
      <Ends seconds={seconds} style={s.until} />
    </>
  );

const More = ({onPress, low}: {onPress: () => void; low?: boolean}) => (
  <Tap uiId="card.more" flat onPress={onPress} hitSlop={2} importantForAccessibility="no" style={[s.more, low && s.low]}>
    <Icon name="more" size={20} color={colors.textFaint} />
  </Tap>
);

type Props = {
  item: HeroItem;
  width: number;
  /** a landscape picture (an episode always has one) */
  wide?: boolean;
  /** what somebody is in the middle of: which episode it is, how much is left, and until when it runs */
  going?: boolean;
  /** a line under the name of a poster; without it a poster has no words */
  words?: string | null;
  /** a poster with words has a "…" too */
  more?: boolean;
  /** choosing several: is it chosen (left out: nobody is choosing) */
  picked?: boolean;
  onPress: (i: HeroItem) => void;
  onMenu?: (i: HeroItem) => void;
};

function Card({item, width, wide, going, words, more, picked, onPress, onMenu}: Props) {
  const land = wide || isEpisode(item);
  const w = cardWords(item);
  const g = going ? goingWords(item) : null;
  const lit = w.share !== null && w.share >= 0.05; // (less than that is a speck, not a place)
  const fact = g ? [[g.number, g.called].filter(Boolean).join(' · '), g.much].filter(Boolean).join(', ') : words !== undefined ? words : w.fact;
  const choosing = picked !== undefined;
  const rests = useRests(item);
  const here = !land && !going && !choosing && isHere(item); // (what somebody is in the middle of is here anyway)
  const menu = onMenu && !choosing ? () => onMenu(item) : undefined;
  return (
    <Tap
      uiId="card.open"
      give={0.975}
      hitSlop={0}
      accessibilityRole={choosing ? 'checkbox' : 'button'}
      accessibilityState={choosing ? {checked: picked} : undefined}
      accessibilityLabel={[w.name, fact, w.mark, here && HERE.toLowerCase()].filter(Boolean).join(', ')}
      accessibilityActions={menu ? MENU : undefined}
      onAccessibilityAction={menu}
      onPress={() => onPress(item)}
      onPressIn={choosing ? undefined : () => fingerOn(item)}
      onPressOut={fingerOff}
      onLongPress={
        menu &&
        (() => {
          phoneNative.haptic('long');
          menu();
        })
      }
      delayLongPress={420}
      style={[{width}, rests && s.rests]}>
      <View style={[s.pic, {height: Math.round(land ? (width * 9) / 16 : width * 1.5)}, picked && s.small]}>
        <Pic from={land ? wideArt(item) : posterArt(item)} width={width} name={w.name} radius={radius.picture} rim={false} />
        <View style={[s.rim, lit && s.foot]} pointerEvents="none" />
        {here ? (
          <View style={s.here} pointerEvents="none">
            <Icon name="play" size={14} color="#062417" />
          </View>
        ) : null}
        {w.mark ? <Mark text={land ? w.mark : w.mark.replace(MANY, '')} /> : null}
        {lit ? <Track share={w.share!} style={s.track} point={!!g} /> : null}
        {picked ? <View style={s.shade} pointerEvents="none" /> : null}
        {choosing ? (
          <View style={[s.pick, picked && s.picked]} pointerEvents="none">
            {picked ? <Icon name="check" size={17} color={colors.onPrimary} /> : null}
          </View>
        ) : null}
      </View>
      {land || words !== undefined ? (
        <View style={[s.words, land && !!menu && s.room]}>
          <Text style={[type.name, more && s.tight]} numberOfLines={land || more ? 1 : 2}>
            {w.name}
          </Text>
          {g ? (
            <>
              {g.number ? (
                <Text style={[type.small, s.fact]} numberOfLines={1}>
                  {[g.number, g.called].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
              {g.much ? (
                <Text style={[type.small, s.fact, s.much]} numberOfLines={1}>
                  {g.much}
                  {g.left ? <Until seconds={g.left} /> : null}
                </Text>
              ) : null}
            </>
          ) : (
            <View>
              <Text style={[type.small, s.fact, more && s.beside]} numberOfLines={land ? 1 : more ? 3 : 2}>
                {(more ? fact?.replace(' · ', '\n') : fact) || ' '}
              </Text>
              {menu && more && !land ? <More onPress={menu} low /> : null}
            </View>
          )}
          {menu && land ? <More onPress={menu} /> : null}
        </View>
      ) : null}
    </Tap>
  );
}
export default memo(Card);

const MANY = / episodes$/; // ("2 new": a poster has no room for the rest)
const MENU = [{name: 'longpress', label: 'More about it'}];

/** How wide cards are in a window: three posters and a piece of the fourth on a phone. */
const clamp = (min: number, v: number, max: number) => Math.round(Math.max(min, Math.min(max, v)));
export const cardWidth = (window: number, wide?: boolean) =>
  wide ? (window <= 760 ? Math.round(window * size.wide) : clamp(250, window * 0.235, 380)) : window <= 760 ? Math.round(window * size.poster) : clamp(128, window * 0.122, 200);

const s = StyleSheet.create({
  // (no clipping: a clip on every card costs every frame of a scroll; the picture rounds itself)
  pic: {borderRadius: radius.picture, backgroundColor: colors.picture},
  rim: {...StyleSheet.absoluteFill, borderRadius: radius.picture, borderWidth: 1, borderColor: colors.rim},
  foot: {experimental_backgroundImage: ramp.cardFoot},
  track: {position: 'absolute', left: 12, right: 12, bottom: 11},
  mark: {position: 'absolute', left: 8, bottom: 8, maxWidth: '88%', height: 26, paddingHorizontal: 8, borderRadius: radius.mark, justifyContent: 'center', backgroundColor: 'rgba(9,8,18,0.82)'},
  // it is on the server: Play starts it at once
  here: {position: 'absolute', left: 8, top: 8, width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.good},
  small: {transform: [{scale: 0.94}]},
  shade: {...StyleSheet.absoluteFill, borderRadius: radius.picture, backgroundColor: 'rgba(7,7,13,0.5)'},
  pick: {position: 'absolute', top: 8, right: 8, width: 27, height: 27, borderRadius: 14, borderWidth: 2, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(9,8,18,0.5)'},
  picked: {backgroundColor: colors.primary},
  words: {marginTop: 10},
  room: {paddingRight: 34},
  fact: {marginTop: -1},
  // (nothing stands beside the last line)
  much: {color: colors.textDim, marginRight: -34},
  until: {color: colors.textFaint},
  tight: {fontSize: 15.2},
  beside: {minHeight: 34, paddingRight: 28, fontSize: 13.2, lineHeight: 17},
  rests: {opacity: 0.4},
  more: {position: 'absolute', right: -8, top: -6, width: size.tap, height: size.tap, alignItems: 'center', justifyContent: 'center', borderRadius: 12},
  // (beside the first line under the name, however large the letters are)
  low: {top: -16, right: -14},
});
