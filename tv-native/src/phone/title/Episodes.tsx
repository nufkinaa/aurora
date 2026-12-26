// A season's episodes, a line each: a press plays, holding it or its three dots has the rest. Those before
// the one you are at are one line until it is pressed.
import React, {memo, useState} from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';
import {artSrc as sized, imgSrc} from '../../api';
import type {Ep, EpCard, SeasonOf, Title} from '../../title/data';
import {HERE} from '../../title/formats';
import {FADE_MS} from '../lowEnd';
import {comingWords, frameOf} from '../offline/pageRules';
import {markOf} from '../offline/rules';
import {offlineAvailable, useOffline} from '../offline/store';
import {useWishes, wishOf} from '../offline/wishes';
import {IconBtn} from '../ui/Btn';
import Icon from '../ui/Icon';
import Lit from '../ui/Lit';
import Tap from '../ui/Tap';
import Track from '../ui/Track';
import Words from '../ui/Words';
import {colors, radius, ramp, size, space, type} from '../theme';
import {seasonName} from './More';

const PIC = {w: 128, h: 72};

/** The seasons as words, and what can be done with the one on show. */
export function Seasons({t, season, onPick, onMenu}: {t: Title; season: SeasonOf; onPick: (n: number) => void; onMenu?: () => void}) {
  return (
    <View style={s.seasons}>
      <Words words={t.seasons.map(x => ({key: x.number, label: seasonName(x.number)}))} value={season.number} onChange={onPick} uiId="detail.season.pick" style={s.words} />
      {onMenu ? <IconBtn icon="more" says="This season" uiId="detail.season.open" onPress={onMenu} style={s.dots} /> : null}
    </View>
  );
}

export function Fold({words, open, onPress}: {words: string; open: boolean; onPress: () => void}) {
  return (
    <Tap flat uiId="detail.sources.fold" hitSlop={0} onPress={onPress} accessibilityRole="button" accessibilityLabel={words} accessibilityState={{expanded: open}} style={s.fold}>
      <Icon name={open ? 'chevronDown' : 'chevronRight'} size={18} color={colors.textDim} />
      <Text style={[type.button, s.foldWords]}>{words}</Text>
    </Tap>
  );
}

/** A frame of the episode: the catalogue's, or one out of the file. */
function Still({ep}: {ep: Ep}) {
  const own = ep.local ? frameOf(ep.local.id, ep.local.duration) : null;
  const [failed, setFailed] = useState(false);
  const src = !failed && ep.still ? sized(ep.still, PIC.w).src : own ? imgSrc(own) : null;
  return src ? <Image source={src} style={s.still} resizeMode="cover" fadeDuration={FADE_MS} onError={() => setFailed(true)} /> : null;
}

/** How long it is; or, of one that is coming onto this phone, how far that is. (Its own part of the row: it moves on
 *  many times a minute.) */
function Sub({imdbId, ep, sub, coming}: {imdbId: string | null; ep: Ep; sub: string; coming: boolean}) {
  const copy = useOffline().find(c => !!ep.local && c.id === ep.local.id);
  useWishes();
  const st = markOf(copy);
  const wish = !ep.local && !coming && imdbId && offlineAvailable() ? wishOf({type: 'show', imdbId, season: ep.season, episode: ep.episode}) : null;
  const words =
    st === 'saved' ? [sub, 'on this device'].filter(Boolean).join(', ')
    : copy ? comingWords(copy)
    : wish?.scope === 'title' ? "When it's ready"
    : sub;
  return <Text style={[type.small, (coming || (st !== 'none' && st !== 'saved') || wish?.scope === 'title') && s.coming]}>{words}</Text>;
}

/** `alone`: the page of what is on this phone. Its cards say all there is to say, and one that is not here has no menu.
    `plain`: without their pictures, when there are none. */
type Props = {card: EpCard; imdbId: string | null; first?: boolean; alone?: boolean; plain?: boolean; onPlay: (ep: Ep) => void; onMenu: (ep: Ep) => void};
export const Episode = memo(
  function Episode({card, imdbId, first, alone, plain, onPlay, onMenu}: Props) {
    const {ep, title, sub, share, seen, waits, away, coming, here, mine} = card;
    const more = !waits && (here || !alone);
    const menu = () => onMenu(ep);
    const line = (
      <View style={[s.line, waits && s.lineEnd]}>
        {seen ? <Icon name="check" size={16} color={colors.good} /> : null}
        {here && !waits ? <View style={s.plays}><Icon name="play" size={15} color={colors.good} /></View> : null}
        {waits || alone ? <Text style={type.small}>{sub}</Text> : <Sub imdbId={imdbId} ep={ep} sub={sub} coming={!!coming} />}
      </View>
    );
    return (
      <View style={[s.ep, !first && s.rule]}>
        <Tap
          flat
          uiId="detail.episode.play"
          hitSlop={0}
          disabled={waits}
          onPress={() => onPlay(ep)}
          onLongPress={more ? menu : undefined}
          delayLongPress={420}
          accessibilityRole="button"
          accessibilityState={{disabled: waits}}
          accessibilityLabel={[mine, title, sub, here && !waits && !alone && HERE.toLowerCase()].filter(Boolean).join(', ')}
          accessibilityActions={more ? MENU : undefined}
          onAccessibilityAction={menu}
          style={[s.go, (waits || plain) && s.waits]}>
          {waits || plain ? null : (
            <View style={[s.pic, mine && s.lit]}>
              <View style={[StyleSheet.absoluteFill, (seen || away) && s.past, mine && s.inside]}>
                <Still ep={ep} />
              </View>
              {mine ? null : <View style={[StyleSheet.absoluteFill, s.rim]} />}
              {share !== null && share > 0 ? <Track share={share} style={s.track} /> : null}
            </View>
          )}
          <View style={s.say}>
            {mine ? <Lit style={s.mine}>{mine}</Lit> : null}
            <Text style={[type.name, s.name, (seen || waits || away) && s.dim]} numberOfLines={2}>
              {title}
            </Text>
            {waits ? null : line}
          </View>
          {waits ? line : null}
        </Tap>
        {!more ? null : <IconBtn icon="more" small says={`More about episode ${ep.episode}`} uiId="detail.episode.wish" color={colors.textFaint} onPress={menu} style={s.more} />}
      </View>
    );
  },
  // (the cards are made anew with every answer: only one that says something else is drawn again)
  (a, b) =>
    a.first === b.first &&
    a.alone === b.alone &&
    a.plain === b.plain &&
    a.onPlay === b.onPlay &&
    a.onMenu === b.onMenu &&
    a.card.title === b.card.title &&
    a.card.sub === b.card.sub &&
    a.card.share === b.card.share &&
    a.card.seen === b.card.seen &&
    a.card.waits === b.card.waits &&
    a.card.away === b.card.away &&
    a.card.coming === b.card.coming &&
    a.card.mine === b.card.mine &&
    a.card.ep.still === b.card.ep.still &&
    a.card.ep.local?.id === b.card.ep.local?.id,
);

const MENU = [{name: 'longpress', label: 'More about it'}];
const s = StyleSheet.create({
  seasons: {flexDirection: 'row', alignItems: 'center', marginBottom: 6},
  words: {flexGrow: 1, flexShrink: 1, flexBasis: 0},
  dots: {marginRight: 6},
  fold: {minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: space.page},
  foldWords: {flex: 1, color: colors.textDim},
  ep: {flexDirection: 'row', alignItems: 'center', marginHorizontal: space.page},
  rule: {borderTopWidth: 1, borderTopColor: colors.line},
  go: {flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10},
  waits: {minHeight: 60},
  pic: {width: PIC.w, height: PIC.h, borderRadius: radius.picture, overflow: 'hidden', backgroundColor: colors.picture},
  still: {width: PIC.w, height: PIC.h},
  rim: {borderRadius: radius.picture, borderWidth: 1, borderColor: colors.rim},
  past: {opacity: 0.55},
  // (the one they are at: the watched line's own light round its picture)
  lit: {experimental_backgroundImage: ramp.track},
  inside: {margin: 2, borderRadius: radius.picture - 2, overflow: 'hidden', backgroundColor: colors.picture},
  mine: {fontSize: 14, lineHeight: 19, fontWeight: '700'},
  track: {position: 'absolute', left: 8, right: 8, bottom: 7},
  say: {flex: 1, minWidth: 0},
  name: {fontSize: 16, lineHeight: 21},
  dim: {color: colors.textDim},
  line: {flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2},
  // (its picture has air on both sides)
  plays: {marginHorizontal: -3},
  lineEnd: {marginTop: 0},
  coming: {color: colors.text},
  more: {marginRight: -13, minHeight: size.tap},
});
