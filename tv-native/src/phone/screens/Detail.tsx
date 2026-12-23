// A title's page, one for everything: a film or a show, here or not yet. The picture with its name, the
// light as far as you are, one button and five tools; under it the story, the episodes, who is in it and
// what is like it. What it knows and does: ../../title.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {FlatList, StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import type {HeroItem, XrayPerson} from '../../api';
import {shareOf, whenWords} from '../../downloadsPage';
import type {RootStackParamList} from '../../navigation';
import {canNavigate} from '../../navLock';
import {openItem} from '../../openItem';
import {openPeek} from '../../overlay';
import {useAround} from '../../title/around';
import {asCard, Ep, epCards, EpCard, epCode, foldAt, foldWords} from '../../title/data';
import {jobOf} from '../../title/get';
import {usePage} from '../../title/usePage';
import {endsWords, lengthWords} from '../../when';
import {useNoConnection} from '../offline/reach';
import RestTitle, {copiesOfTitle} from '../offline/RestTitle';
import {useOffline} from '../offline/store';
import {openPerson} from '../sheets/PersonSheet';
import {setTab} from '../tabs';
import {colors, radius, size, space, type} from '../theme';
import Cast from '../title/Cast';
import {Episode, Fold, Seasons} from '../title/Episodes';
import {openEpisode, openSeason, trailer} from '../title/More';
import {FromThem, openFilms, SeriesNote} from '../title/Notes';
import Tools from '../title/Tools';
import {openVersions} from '../title/Versions';
import Bone from '../ui/Bone';
import Btn from '../ui/Btn';
import {useDockSpace} from '../ui/Dock';
import Empty from '../ui/Empty';
import Hero, {Fact, useSideways} from '../ui/Hero';
import Icon from '../ui/Icon';
import Shelf from '../ui/Shelf';
import Tap from '../ui/Tap';
import Top, {useBarBottom, useTop} from '../ui/Top';

const AGAIN_MS = 5000;
const STORY_LINES = 4;
const STORY_LONG = 190; // (about as much as those lines hold)

export default function Detail({route, navigation}: NativeStackScreenProps<RootStackParamList, 'Detail'>) {
  const live = useIsFocused();
  const list = useRef<FlatList<EpCard>>(null);
  const top = useTop();
  const barBottom = useBarBottom();
  const beside = useSideways();
  const large = useWindowDimensions().fontScale > 1.15;
  const dock = useDockSpace();
  const toTop = () => list.current?.scrollToOffset({offset: 0, animated: true});
  const {page, setSeason, from, listed, list: setList, line, waiting, act} = usePage(route.params, navigation, live, {versions: openVersions, onWait: toTop, brief: true});
  const {t, state, jobs, admin, gone, cut, ready, whole, season, place, canGet, retry} = page;
  const around = useAround(t, ready, page.profileId);
  const now = useRef(page);
  now.current = page;

  // ---- no connection: a page that has nothing to show rests, and carries on by itself --------------------------
  const away = useNoConnection();
  const saved = useOffline();
  const seen = useRef(false);
  if (ready && !cut && !gone) seen.current = true;
  const rested = useRef(false); // (it goes on resting while it asks again)
  const rests = !t.lib && !seen.current && (away || cut || (rested.current && !ready && !gone));
  rested.current = rests;
  useEffect(() => {
    if (!cut || !live) return;
    const again = setTimeout(retry, AGAIN_MS);
    return () => clearTimeout(again);
  }, [cut, live, retry]);

  // ---- the episodes ------------------------------------------------------------------------------------------------
  const [open, setOpen] = useState<number | null>(null); // the season whose fold is open
  const cards = useMemo(() => {
    const coming = (ep: Ep) => {
      const j = jobOf(t, jobs, ep);
      return j && {words: whenWords(j, admin), share: shareOf(j) || 0};
    };
    return season ? epCards(t, state, season, coming, canGet) : [];
  }, [t, state, season, jobs, admin, canGet]);
  const fold = season ? foldAt(t, state, season, place) : 0;
  const unfolded = open === season?.number;
  const shown = fold && !unfolded ? cards.slice(fold) : cards;
  const play = useCallback((ep: Ep) => now.current.play(ep), []);
  const menu = useCallback((ep: Ep) => openEpisode(now.current, ep), []);

  // ---- where a press leads -----------------------------------------------------------------------------------------
  const openTitle = useCallback((i: HeroItem) => openItem(navigation as never, i), [navigation]);
  const openMenu = useCallback((i: HeroItem) => openPeek(i), []);
  const person = useCallback((who: XrayPerson) => openPerson(who, {of: t.imdbId, type: t.isShow ? 'series' : 'movie'}), [t.imdbId, t.isShow]);
  const {series} = around;
  const openSeries = () => {
    if (!series!.id) return openFilms(series!, t.imdbId, openTitle);
    if (canNavigate(navigation as never)) navigation.push('Franchise', {id: series!.id, name: series!.name});
  };

  if (rests) {
    const id = t.lib?.id || route.params.item.inLibrary || route.params.item.id;
    const copies = copiesOfTitle(saved, {id, showId: id});
    return (
      <View style={s.root}>
        <RestTitle title={t.name || copies.next?.showTitle || copies.next?.title || 'This title'} cover={t.poster} copies={copies} onRetry={retry} />
        <Top />
      </View>
    );
  }
  if (gone) {
    const home = {
      label: 'Go to Home',
      onPress: () => {
        navigation.popToTop();
        setTab('home');
      },
    };
    return (
      <View style={s.root}>
        <Empty
          {...(gone.why === 'closed'
            ? {title: page.kids ? 'This one is for grown-ups' : 'Not for this profile', text: gone.message, action: home}
            : gone.why === 'missing'
            ? {title: "It isn't here any more", text: 'Somebody took it off the server, or the address is wrong.', action: home}
            : {title: "This one didn't open", text: 'Try again in a minute.', action: {label: 'Try again', uiId: 'detail.sources.retry', onPress: retry}})}
          style={{paddingTop: barBottom}}
        />
        <Top />
      </View>
    );
  }

  // ---- the words over the picture --------------------------------------------------------------------------------------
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
  const beginning = !waiting && !place.begun && ready && t.trailers.length > 0;

  return (
    <View style={s.root}>
      <FlatList
        ref={list}
        data={shown}
        keyExtractor={c => `${c.ep.season}x${c.ep.episode}`}
        renderItem={({item, index}) => <Episode card={item} imdbId={page.t?.imdbId || null} first={!index && !fold} onPlay={play} onMenu={menu} />}
        ListHeaderComponent={
          <>
            <Hero
              item={asCard(t)}
              share={waiting ? waiting.share : place.share}
              power={place.done && !waiting ? 0.45 : 1}
              waiting={!!waiting}
              facts={waiting?.ep ? undefined : facts.filter(Boolean).slice(0, room)}
              small={small}
              big={waiting?.words}
              after={waiting ? null : <Tools page={page} listed={listed} onList={() => setList(!listed, true)} />}>
              <Btn
                wide
                primary={!waiting && !act.nothing}
                icon={waiting || act.nothing ? undefined : 'play'}
                label={act.word}
                busy={act.busy}
                disabled={act.nothing}
                uiId="detail.play"
                onPress={act.press}
              />
              {waiting?.stop ? <Btn quiet label="Stop" uiId="detail.download.cancel" onPress={waiting.stop} /> : null}
            </Hero>
            {beginning ? (
              <Tap uiId="detail.trailer" accessibilityRole="button" accessibilityLabel="Trailer" onPress={() => trailer(page)} style={[s.trailer, {top: barBottom + 10}]}>
                <View style={s.trailerPlay}>
                  <Icon name="play" size={17} color={colors.text} />
                </View>
                <Text style={[type.buttonSmall, s.trailerWord]}>Trailer</Text>
              </Tap>
            ) : null}
            <View style={s.under} />
            <Story text={t.story} waits={!t.story && !whole} />
            {from.length && page.notForMe ? <FromThem from={from} onHide={page.notForMe} /> : null}
            {series ? <SeriesNote series={series} onPress={openSeries} /> : null}
            {season ? <Seasons t={t} season={season} onPick={setSeason} onMenu={() => openSeason(page, season)} /> : null}
            {season && fold ? <Fold words={foldWords(t, state, season, fold)} open={unfolded} onPress={() => setOpen(unfolded ? null : season.number)} /> : null}
          </>
        }
        ListFooterComponent={
          <View style={season ? s.afterEpisodes : null}>
            <Cast people={around.people} onPress={person} />
            {around.similar.length ? <Shelf title="More like this" items={around.similar} onPress={openTitle} onMenu={openMenu} /> : null}
          </View>
        }
        contentContainerStyle={{paddingBottom: dock}}
        onScroll={top.onScroll}
        scrollEventThrottle={32}
        initialNumToRender={3}
        maxToRenderPerBatch={6}
        windowSize={7}
        showsVerticalScrollIndicator={false}
      />
      <Top bar={top} title={t.name} />
    </View>
  );
}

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
  root: {flex: 1},
  trailer: {position: 'absolute', right: 14, minHeight: size.tap, flexDirection: 'row', alignItems: 'center', gap: 9},
  trailerPlay: {width: 38, height: 38, borderRadius: 19, paddingLeft: 2, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(9,8,18,0.6)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.55)'},
  trailerWord: {textShadowColor: 'rgba(0,0,0,0.7)', textShadowRadius: 12},
  under: {height: 14},
  storyRoom: {marginHorizontal: space.page - 6, paddingHorizontal: 6, marginBottom: 22, borderRadius: radius.mark},
  story: {color: '#d5d3e4'},
  fromRight: {textAlign: 'right'},
  bones: {marginHorizontal: space.page, marginBottom: 28, marginTop: 6, gap: 12},
  afterEpisodes: {paddingTop: 30},
});
