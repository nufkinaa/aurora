// A title's page as it is drawn: the picture with its name, one button and the tools; under it the story,
// the episodes, who is in it and what is like it. What stands in it comes from the server (../screens/Detail)
// or from what is on this phone (./here).
import React, {useCallback, useState} from 'react';
import {FlatList, StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import type {HeroItem, ProfileState, XrayPerson} from '../../api';
import {Stands} from '../../title/CopyWords';
import {asCard, Ep, EpCard, epCode, foldAt, foldWords, Place, SeasonOf, Title} from '../../title/data';
import type {standing} from '../../title/formats';
import {endsWords, lengthWords} from '../../when';
import {colors, radius, space, type} from '../theme';
import Bone from '../ui/Bone';
import Btn from '../ui/Btn';
import Hero, {Fact, useSideways} from '../ui/Hero';
import Icon from '../ui/Icon';
import Shelf from '../ui/Shelf';
import Tap from '../ui/Tap';
import Top, {useTop} from '../ui/Top';
import {useSides} from '../ui/sides';
import Cast from './Cast';
import {Episode, Fold, Seasons} from './Episodes';

const STORY_LINES = 4;
const STORY_LONG = 190; // (about as much as those lines hold)

export type BodyProps = {
  t: Title;
  state: ProfileState | null;
  place: Place;
  season: SeasonOf | null;
  /** its episodes */
  cards: EpCard[];
  /** the story may still come */
  waits?: boolean;
  /** the one button */
  act: {word: string; nothing: boolean; plays: boolean; busy?: boolean; press: () => void};
  waiting?: {ep: Ep | null; words: string; share: number; stop: (() => void) | null} | null;
  /** is it on the server, and what is it (`onCopy`: a press opens its versions) */
  stands?: ReturnType<typeof standing>;
  onCopy?: () => void;
  /** over the button: when it comes out, for one that is not here */
  line?: string | null;
  tools: React.ReactNode;
  /** the drawn name, when it is on this phone (Hero) */
  name?: string | null;
  /** why what needs the server is not there: only what is on this phone plays */
  why?: string | null;
  /** it is the page of what is on this phone */
  alone?: boolean;
  /** between the story and the episodes */
  notes?: React.ReactNode;
  onSeason: (n: number) => void;
  onSeasonMenu?: () => void;
  onPlay: (ep: Ep) => void;
  onEpisode: (ep: Ep) => void;
  people: XrayPerson[];
  onPerson?: (p: XrayPerson) => void;
  similar?: {items: HeroItem[]; open: (i: HeroItem) => void; menu: (i: HeroItem) => void} | null;
  /** at the end of the bar */
  right?: React.ReactNode;
  /** the room its foot leaves */
  foot: number;
  listRef?: React.Ref<FlatList<EpCard>>;
};

export default function Body(p: BodyProps) {
  const {t, state, place, season, cards, act, waiting, line, alone, onPlay, onEpisode, similar} = p;
  const top = useTop();
  const beside = useSideways();
  const sides = useSides();
  const large = useWindowDimensions().fontScale > 1.15;
  const [open, setOpen] = useState<number | null>(null); // the season whose fold is open
  const fold = season ? foldAt(t, state, season, place) : 0;
  const unfolded = open === season?.number;
  const plain = !!alone && !cards.some(c => c.ep.still); // (none of its pictures is on this phone)
  const render = useCallback(
    ({item, index}: {item: EpCard; index: number}) => <Episode card={item} imdbId={t.imdbId} alone={alone} plain={plain} first={!index && !fold} onPlay={onPlay} onMenu={onEpisode} />,
    [t.imdbId, alone, plain, fold, onPlay, onEpisode],
  );

  // ---- the words over the picture ----
  const left = place.resume ? place.minutes * 60 : 0;
  const seasons = t.seasons.filter(x => x.number > 0).length;
  const inLine = !!left && (!t.isShow || (beside && large)); // (lying down with large letters there is no height for a line of its own)
  const ends = place.done || line || waiting ? 0 : inLine ? left : t.isShow || !t.lib ? 0 : t.length;
  const long = inLine ? `${lengthWords(left)} left` : t.isShow ? (seasons ? `${seasons} season${seasons === 1 ? '' : 's'}` : null) : t.length ? lengthWords(t.length) : null;
  const room = beside ? 5 : large ? 3 : 4; // (as many as fit in one line)
  const facts: (Fact | null)[] = [
    t.score ? {score: Number(t.score).toFixed(1)} : null,
    t.year && !(large && ends && !beside) ? String(t.year) : null,
    long,
    ends ? {ends} : null,
    ...(ends ? [] : t.genres.slice(0, 2)),
  ];
  const small = waiting
    ? waiting.ep && [epCode(waiting.ep), waiting.ep.name].filter(Boolean).join(' · ')
    : t.lib?.unavailable?.message || line || (left && !inLine ? `${lengthWords(left)} left, ${endsWords(left)}` : null);

  return (
    <>
      <FlatList
        ref={p.listRef}
        data={fold && !unfolded ? cards.slice(fold) : cards}
        keyExtractor={keyOf}
        renderItem={render}
        ListHeaderComponent={
          <>
            <Hero
              item={asCard(t)}
              name={p.name}
              share={waiting ? waiting.share : place.share}
              power={place.done && !waiting ? 0.45 : 1}
              waiting={!!waiting}
              facts={waiting?.ep ? undefined : facts.filter(Boolean).slice(0, room)}
              copy={waiting || !p.stands || (beside && t.isShow) ? null : <CopyLine stands={p.stands} left={beside} onPress={p.onCopy} />}
              small={small}
              big={waiting?.words}
              after={waiting ? null : p.tools}>
              <Btn
                wide
                primary={!waiting && !act.nothing}
                icon={act.plays ? 'play' : undefined}
                label={act.word}
                busy={act.busy}
                disabled={act.nothing}
                uiId="detail.play"
                onPress={act.press}
              />
              {waiting?.stop ? <Btn quiet label="Stop" uiId="detail.download.cancel" onPress={waiting.stop} /> : null}
            </Hero>
            <View style={s.under} />
            {p.why ? (
              <Text style={[type.small, s.why]} accessibilityLiveRegion="polite">
                {p.why}
              </Text>
            ) : null}
            <Story text={t.story} waits={!!p.waits} />
            {p.notes}
            {season ? <Seasons t={t} season={season} onPick={p.onSeason} onMenu={p.onSeasonMenu} /> : null}
            {season && fold ? <Fold words={foldWords(t, state, season, fold)} open={unfolded} onPress={() => setOpen(unfolded ? null : season.number)} /> : null}
          </>
        }
        ListFooterComponent={
          <View style={season ? s.afterEpisodes : null}>
            <Cast people={p.people} onPress={p.onPerson} />
            {similar?.items.length ? <Shelf title="More like this" items={similar.items} onPress={similar.open} onMenu={similar.menu} /> : null}
          </View>
        }
        style={sides.list}
        contentContainerStyle={[{paddingBottom: p.foot}, sides.inList]}
        onScroll={top.onScroll}
        scrollEventThrottle={32}
        initialNumToRender={3}
        maxToRenderPerBatch={6}
        windowSize={7}
        showsVerticalScrollIndicator={false}
      />
      <Top bar={top} over title={t.name} right={p.right} />
    </>
  );
}
/** Under the facts: on the server or not yet, and its picture and sound. */
function CopyLine({stands, left, onPress}: {stands: NonNullable<BodyProps['stands']>; left: boolean; onPress?: () => void}) {
  const style = [s.copy, left && s.copyLeft];
  if (!onPress) return <Stands {...stands} style={style} />;
  return (
    <Tap flat uiId="detail.sources" hitSlop={0} onPress={onPress} accessibilityRole="button" accessibilityLabel={`${[stands.words, ...stands.tags.map(x => x.words)].join(', ')}. Versions`}>
      <Stands {...stands} style={style}>
        <Icon name="chevronRight" size={17} color={colors.textDim} />
      </Stands>
    </Tap>
  );
}
const keyOf = (c: EpCard) => `${c.ep.season}x${c.ep.episode}`;

const HEBREW = /^[^a-z\u0590-\u07ff]*[\u0590-\u07ff]/i;
/** The story, as much as one reads before deciding; a press brings the rest. */
function Story({text, waits}: {text: string; waits: boolean}) {
  const [all, setAll] = useState(false);
  if (waits)
    return (
      <View style={s.bones}>
        <Bone h={12} r={6} />
        <Bone w="62%" h={12} r={6} />
      </View>
    );
  if (!text) return null;
  const long = text.length > STORY_LONG;
  const words = (
    <Text style={[type.body, s.story, HEBREW.test(text) && s.fromRight]} numberOfLines={all ? undefined : STORY_LINES}>
      {text}
    </Text>
  );
  return long ? (
    <Tap flat uiId="detail.synopsis.more" hitSlop={0} onPress={() => setAll(!all)} accessibilityRole="button" accessibilityLabel={text} accessibilityState={{expanded: all}} style={s.storyRoom}>
      {words}
    </Tap>
  ) : (
    <View style={s.storyRoom}>{words}</View>
  );
}

const s = StyleSheet.create({
  under: {height: 14},
  // (as high as a finger needs, and close to the facts it goes on from)
  copy: {minHeight: 44, justifyContent: 'center', alignContent: 'center', paddingTop: 8, paddingBottom: 10, marginTop: -2, marginBottom: -4},
  copyLeft: {justifyContent: 'flex-start'},
  why: {marginHorizontal: space.page, marginBottom: 16},
  storyRoom: {marginHorizontal: space.page - 6, paddingHorizontal: 6, marginBottom: 22, borderRadius: radius.mark},
  story: {color: '#d5d3e4'},
  fromRight: {textAlign: 'right'},
  bones: {marginHorizontal: space.page, marginBottom: 28, marginTop: 6, gap: 12},
  afterEpisodes: {paddingTop: 30},
});
