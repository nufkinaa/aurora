// A title's page, one for everything: a film or a show, here or not yet. The picture with its name, the
// horizon lit as far as this person is, one button; under it, in the same sliding column as Home's, the
// episodes, who is in it, what is like it and the films it belongs with. What it knows: title/useTitle.ts.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Animated, StyleSheet, Text, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import {ALL_IN_ORDER} from '../components/Card';
import Column, {ColumnApi} from '../components/Column';
import Ends from '../components/Ends';
import {Acts, GAP, HeroPicture, Name, styles as hero} from '../components/HomeHero';
import Icon from '../components/Icon';
import NavRail from '../components/NavRail';
import Row from '../components/Row';
import {Empty, ErrorState} from '../components/States';
import type {StripApi} from '../components/Strip';
import {api, HeroItem, LIST_ADDED, MyDownload, Stream} from '../api';
import {useApp} from '../AppContext';
import {fmtAirDate} from '../detailLogic';
import {failedWords, shareOf, whenWords} from '../downloadsPage';
import {afterFocusLeaves, pressMovedFocus, requestRailOpen, useFocusFallback, useIsLive, useTVKeys} from '../focus';
import {colRowId, COL_TOP_ID, columnTargets, Layout, restOffset} from '../homeLayout';
import {householdChanged} from '../householdLive';
import {bannerLine, ltr, notesShown, titleKey, WORDS as HH} from '../householdRecs';
import {RootStackParamList} from '../navigation';
import {canNavigate, navWait} from '../navLock';
import {onMyList, setMyList} from '../myList';
import {openItem} from '../openItem';
import {openActions, overlayOpen} from '../overlay';
import {fallbackSources, streamPlayItem} from '../playBest';
import {dropAhead, warmStart} from '../playback/ahead';
import {warmItem} from '../prefetch';
import {isEarly} from '../releaseWords';
import {whenSettled} from '../settle';
import {titleShown} from '../telemetry';
import theme, {EASE, onPicture, useTvMetrics} from '../theme';
import {People, useBelow} from '../title/Below';
import {airedOf, asCard, At, copiesOf, Ep, epCode, episodesOf, factsOf, fileOf, findEp, firstWord, isWatched, likedOf, placeIn, playWord, progressOf} from '../title/data';
import Episodes from '../title/Episodes';
import {jobOf, waited, wishOf} from '../title/get';
import {openMore, TitlePage} from '../title/More';
import {FAILED, look, useTitle} from '../title/useTitle';
import {EARLY_WORDS, openVersions} from '../title/Versions';
import {showToast} from '../toast';
import {prepareTrailer} from '../trailers';
import {track} from '../usage';
import {useRouteShown} from '../useRouteShown';

const {colors, spacing, motion} = theme;
// Play turned into "Keep browsing" under the finger: a second press right after the first means nothing.
const SAME_PRESS_MS = 1200;
const LANDED_MS = 60000;
type Wait = {at: At | null; id: string; since: number; landed?: boolean};
let columnLinks = 0;

export default function Detail({route, navigation}: NativeStackScreenProps<RootStackParamList, 'Detail'>) {
  const {item: card, save, versions} = route.params;
  const {profileId: who} = useApp();
  const profileId = who || '';
  const live = useIsLive();
  const {height, heroH, safeBottom} = useTvMetrics();
  const [wait, setWait] = useState<Wait | null>(null);
  const waitNow = useRef(wait);
  waitNow.current = wait;

  const onEnded = (j: MyDownload) => {
    const w = waitNow.current;
    if (w?.id !== j.id) return;
    if (j.status === 'done') return setWait({...w, landed: true});
    setWait(null);
    if (j.status === 'declined') showToast(failedWords(j, know.admin));
    if (j.status !== 'error') return;
    if (!live || overlayOpen()) return showToast("That one didn't come through");
    const pick = () => openVersions(now.current, findEp(now.current.t, w.at));
    openActions({title: "That one didn't come through", items: [{uiId: 'detail.sources', label: 'Pick another', onPress: () => afterFocusLeaves(pick)}]});
  };
  const know = useTitle(card, profileId, live, onEnded);
  const {t, state, jobs, gone, ready, canGet} = know;

  // ---- where this person is ----------------------------------------------------------------------------------
  // (the episode its card named, until it has been seen)
  const at = card.type === 'show' && card.season != null && card.episode != null ? {season: card.season, episode: card.episode} : null;
  const named = findEp(t, at);
  const asked = named && !isWatched(t, state, named) ? named : null;
  const place = useMemo(() => placeIn(t, state, asked), [t, state, asked]);
  const [picked, setPicked] = useState<number | null>(null);
  const season = t.seasons.find(s => s.number === (picked ?? place.ep?.season)) || t.seasons[0] || null;
  const file = fileOf(t, place.ep);
  const sure = ready && (!!file || know.jobsKnown); // what Play means is settled, and whether one is on its way

  // ---- playing, or getting it first ----------------------------------------------------------------------------
  const playRef = useRef<{requestTVFocus?: () => void} | null>(null);
  useFocusFallback(playRef as never);
  const [asking, setAsking] = useState(false);
  const [eager, setEager] = useState(!!save); // Play was pressed before the page knew what it means
  const busy = useRef(false);
  const ask = (on: boolean) => {
    busy.current = on;
    setAsking(on);
  };
  const nameOf = (ep: Ep | null) => (ep ? `${t.name} \u00b7 ${epCode(ep)}` : t.name);
  const playFile = (id: string, ep: Ep | null, restart?: boolean) => {
    if (canNavigate(navigation)) navigation.push('Player', {id, title: nameOf(ep), epTitle: ep?.name || undefined, restart});
  };
  const waitFor = (ep: Ep | null, job: {id: string}) => {
    setWait({at: ep, id: job.id, since: Date.now()});
    playRef.current?.requestTVFocus?.();
  };
  const fetch = async (ep: Ep | null, s: Stream) => {
    if (busy.current) return;
    ask(true);
    const another = copiesOf(t, ep).length > 0;
    const r = await api.requestDownload(wishOf(t, ep, s, profileId, another)).catch((e: Error) => ({error: e.message, job: undefined, alreadyAvailable: false}));
    ask(false);
    const job = r.job as MyDownload | undefined;
    if (!job) return showToast(r.error || (r.alreadyAvailable ? 'That one is here already' : FAILED));
    know.addJob(job);
    if (another) showToast(`Another one is on its way. ${whenWords(job, know.admin)}.`);
    else waitFor(ep, job);
  };
  const get = async (ep: Ep | null) => {
    if (!canGet) return showToast(`${t.isShow ? 'That episode' : t.name} isn't on this server`);
    if (busy.current) return;
    const going = jobOf(t, jobs, ep);
    if (going) return waitFor(ep, going);
    ask(true);
    const {best, streams, release, failed} = await look(t, ep);
    ask(false);
    if (best) return fetch(ep, best);
    if (failed) return showToast("The search didn't answer. Try again in a moment.");
    if (overlayOpen() || !navigation.isFocused()) return;
    // Only copies from before it came out: said plainly, and never by itself.
    const early = streams.find(isEarly);
    if (early)
      return openActions({
        title: release?.line || 'Only an early copy so far',
        body: EARLY_WORDS,
        items: [
          {label: "I'll wait", onPress: () => {}},
          {label: 'Get it anyway', onPress: () => now.current.fetch(ep, early)},
        ],
      });
    if (streams.length) return openVersions(now.current, ep, true);
    openActions({
      title: release?.line || 'Not to be found yet',
      body: release?.note || `Nobody has ${ep ? `${t.name}, ${epCode(ep)},` : t.name} right now. Try again another day.`,
      items: [listed ? {label: 'All right', onPress: () => {}} : {uiId: 'detail.mylist', label: 'Put it on My List', onPress: () => list(true)}],
    });
  };
  const play = (ep: Ep | null, restart?: boolean) => {
    const here = fileOf(t, ep);
    if (here) return playFile(here.id, ep, restart);
    if (t.isShow && !ep) return;
    const of = ep && t.seasons.find(s => s.number === ep.season);
    if (of && !airedOf(of).includes(ep)) return showToast(ep.released ? `It comes out on ${fmtAirDate(ep.released)}` : 'Nobody knows yet when it comes out');
    get(ep);
  };
  const stream = (ep: Ep | null, s: Stream, all: Stream[]) => {
    const about = {type: t.isShow ? ('series' as const) : ('movie' as const), imdbId: t.imdbId!, title: nameOf(ep), year: t.year, season: ep?.season, episode: ep?.episode, runtime: t.runtime, poster: t.poster};
    const it = streamPlayItem(s, about);
    // (the next ones, for when nobody shares this one any more)
    it.alts = fallbackSources(all, s).map(a => streamPlayItem(a, about));
    if (canNavigate(navigation)) navigation.push('Player', {id: it.id, title: it.title, epTitle: ep?.name || undefined, stream: it});
  };

  // ---- from somebody here ----------------------------------------------------------------------------------------
  const [from, setFrom] = useState<{name: string; note?: string | null}[]>([]);
  const hhKey = titleKey(card, t.imdbId);
  useEffect(() => {
    if (!hhKey || !profileId) return;
    let on = true;
    api.householdFor(profileId, hhKey).then(
      r => {
        if (!on || r.dismissed || !r.from?.length) return;
        setFrom(r.from);
        householdChanged(); // (asking counts as having seen it)
      },
      () => {},
    );
    return () => {
      on = false;
    };
  }, [profileId, hhKey]);
  const notForMe = () =>
    api.householdDismiss(profileId, hhKey!).then(
      () => {
        setFrom([]);
        householdChanged();
        track('feat', {f: 'hhrec-dismiss'});
        showToast(HH.hidden);
      },
      () => showToast(FAILED),
    );

  // ---- my list -----------------------------------------------------------------------------------------------------
  const [listed, setListed] = useState(false);
  useEffect(() => {
    if (!live || !profileId) return;
    let on = true;
    onMyList(profileId, asCard(now.current.t)).then(v => on && setListed(v), () => {});
    return () => {
      on = false;
    };
  }, [live, profileId, t.imdbId, t.lib?.id]);
  const list = async (on: boolean) => {
    setListed(on);
    try {
      await setMyList(profileId, asCard(t), on);
      showToast(on ? LIST_ADDED : 'Removed from My List');
      if (!on || !from.length) return;
      track('feat', {f: 'hhrec-add'});
      householdChanged();
    } catch {
      setListed(!on);
      showToast(FAILED);
    }
  };

  const page: TitlePage = {...know, profileId, place, season, play, playFile, stream, fetch, notForMe: from.length ? notForMe : null};
  const now = useRef(page);
  now.current = page;

  // ---- waiting for one ------------------------------------------------------------------------------------------------
  const job = (wait && jobs.find(j => j.id === wait.id)) || null;
  const waiting = !!job || !!wait?.landed;
  // What was pressed: on a list, the episode it named (and never another in its place).
  const aim = save && at ? named : place.ep;
  const can = ready && (!!fileOf(t, aim) || know.jobsKnown) && (!save || !at || !!named || know.whole);
  useEffect(() => {
    if (!eager || !can) return;
    const soon = setTimeout(() => {
      setEager(false);
      now.current.play(aim);
    }, navWait());
    return () => clearTimeout(soon);
  }, [eager, can, aim]);
  const [toList, setToList] = useState(!!versions);
  useEffect(() => {
    if (!toList || !ready || (at && !named && !know.whole)) return;
    const soon = setTimeout(() => {
      setToList(false);
      if (!overlayOpen()) openVersions(now.current, named);
    }, navWait());
    return () => clearTimeout(soon);
  });
  // One on its way already as the page opens: it waits for it at once.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !sure) return;
    opened.current = true;
    const going = !file && !save && jobOf(t, jobs, place.ep);
    if (going) setWait({at: place.ep, id: going.id, since: 0});
  });
  // It starts by itself, for who is still looking at the page.
  useEffect(() => {
    if (!wait?.landed) return;
    const ep = findEp(t, wait.at);
    const here = fileOf(t, ep);
    if (!here) {
      const give = setTimeout(() => setWait(null), LANDED_MS);
      return () => clearTimeout(give);
    }
    setWait(null);
    if (live && !overlayOpen()) now.current.playFile(here.id, ep);
  }, [wait, t, live]);
  const waitsFor = live && waiting && wait ? wait.id : null;
  useEffect(() => {
    waited.id = waitsFor;
    return () => {
      waited.id = null;
    };
  }, [waitsFor]);
  const leave = () => {
    if (Date.now() - wait!.since < SAME_PRESS_MS) return;
    showToast("You'll hear when it's ready");
    if (navigation.canGoBack()) navigation.goBack();
  };
  const stop = () => {
    const id = wait!.id;
    openActions({
      title: 'Stop getting it?',
      body: 'What came in so far is thrown away. You can always ask for it again.',
      items: [
        {label: 'Keep going', onPress: () => {}},
        {uiId: 'detail.download.cancel', label: 'Stop', danger: true, onPress: () => api.downloadCancel(id, profileId).then(() => setWait(null), () => showToast(FAILED))},
      ],
    });
  };

  // ---- what is asked for once the page is there ---------------------------------------------------------------------
  const [line, setLine] = useState<string | null>(null); // when it comes out, for a film that is not here
  const missing = ready && !t.isShow && !t.lib && canGet;
  useEffect(() => {
    if (!missing) return;
    let on = true;
    look(now.current.t, null).then(({release}) => on && setLine(release && release.state !== 'good' ? release.line : null));
    return () => {
      on = false;
    };
  }, [missing]);
  const onPlay = useRef(false);
  const begun = useRef<string | null>(null);
  const saved = progressOf(t, state, place.ep);
  const savedNow = useRef(saved);
  savedNow.current = saved;
  const left = place.resume ? saved?.position : 0;
  useEffect(() => {
    if (!ready || !file || !live || !profileId) return;
    return whenSettled(() => {
      warmStart(file.id, profileId, savedNow.current, onPlay.current).then(url => {
        if (url) begun.current = url;
      });
    }, 600);
  }, [ready, file, live, left, profileId]);
  useEffect(
    () => () => {
      if (begun.current) dropAhead(begun.current);
    },
    [],
  );
  useEffect(() => {
    if (!t.imdbId || !t.trailers.length) return;
    return whenSettled(() => {
      prepareTrailer({imdbId: t.imdbId, type: t.isShow ? 'show' : 'movie', title: t.name, year: t.year, youtubeIds: t.trailers, maxYoutube: 2}).catch(() => {});
    }, 900);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.imdbId, t.trailers]);
  const below = useBelow(t, ready, profileId);
  useRouteShown(ready || !!gone);
  const here = !!t.lib;
  useEffect(() => {
    if (ready) titleShown(!here);
  }, [ready, here]);

  // ---- the column -------------------------------------------------------------------------------------------------------
  const link = useRef(`title-${++columnLinks}`).current;
  const column = useRef<ColumnApi | null>(null);
  const rows = [season && 'episodes', below.people.length && 'people', below.similar.length && 'similar', below.series && 'series'].filter(Boolean) as string[];
  const rowsNow = useRef(rows);
  rowsNow.current = rows;
  const box = useRef(new Map<string, {y: number; h: number}>()).current;
  const colH = useRef(0);
  const focusRow = useRef(''); // '': the first screen's buttons
  const travelled = useRef(0);
  /** Brings the column to where the shelf in focus belongs (the native side has usually started already). */
  const rest = useCallback(() => {
    const L: Layout = {tops: rowsNow.current.map(k => box.get(k)?.y as number), h: rowsNow.current.map(k => box.get(k)?.h as number), viewportH: height};
    column.current?.setTargets(columnTargets(L, colH.current, spacing.pageY));
    const at = rowsNow.current.indexOf(focusRow.current);
    const to = at < 0 ? 0 : restOffset(at, L, colH.current, spacing.pageY);
    if (to == null || to === travelled.current) return;
    travelled.current = to;
    column.current?.slideTo(0 - to);
  }, [box, height]);
  const toRow = useCallback(
    (key: string) => {
      if (focusRow.current === key) return;
      focusRow.current = key;
      rest();
    },
    [rest],
  );
  const onEpisodes = useCallback(() => toRow('episodes'), [toRow]);
  const onPeople = useCallback(() => toRow('people'), [toRow]);
  const onPoster = useCallback(
    (item: HeroItem, index: number) => {
      toRow(rowsNow.current[index]);
      if (!item.cta) warmItem(item);
    },
    [toRow],
  );
  const holdsEpisodes = useCallback(() => focusRow.current === 'episodes', []);
  const strip = useRef<StripApi>(null);
  // UP from the buttons opens the rail, as on Home.
  const onButtons = useRef(false);
  const onHero = useCallback(
    (on: boolean) => {
      onButtons.current = on;
      if (on) toRow('');
    },
    [toRow],
  );
  useTVKeys(
    useCallback((evt: {eventType: string}) => {
      // (not the press that only just arrived here from the shelf below)
      if (evt.eventType === 'up' && onButtons.current && !focusRow.current && !pressMovedFocus()) requestRailOpen();
    }, []),
  );
  const open = useCallback((item: HeroItem) => openItem(navigation, item), [navigation]);
  const seriesId = below.series?.id;
  const openSeries = useCallback(
    (item: HeroItem) => {
      if (item.id !== ALL_IN_ORDER) return openItem(navigation, item);
      if (canNavigate(navigation)) navigation.push('Franchise', {id: seriesId!});
    },
    [navigation, seriesId],
  );

  // ---- the first screen ---------------------------------------------------------------------------------------------------
  const face = useMemo(() => asCard(t), [t]);
  const come = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (ready) Animated.timing(come, {toValue: 1, duration: motion.med, easing: EASE, useNativeDriver: true, isInteraction: false}).start();
  }, [ready, come]);

  const section = t.isShow ? 'shows' : 'movies';
  if (gone) {
    const home = () => navigation.popToTop();
    return (
      <View style={styles.center}>
        {gone.why === 'failed' ? (
          <ErrorState message="This page did not load" detail={gone.message} onAction={know.retry} />
        ) : gone.why === 'closed' ? (
          <Empty message={know.kids ? 'This one is for grown-ups' : 'Not for this profile'} detail={gone.message} actionLabel="Go to Home" onAction={home} />
        ) : (
          <Empty message="It isn't here any more" detail="Somebody took it off the server." actionLabel="Go to Home" onAction={home} />
        )}
        <NavRail active={section} />
      </View>
    );
  }
  const waitEp = waiting ? findEp(t, wait!.at) : null;
  const note = notesShown(from)[0] || bannerLine(from);
  const small = waiting
    ? waitEp && [epCode(waitEp), waitEp.name].filter(Boolean).join(', ')
    : t.lib?.unavailable?.message || (asking ? 'Looking for a good copy' : null) || (place.done ? likedOf(state?.ratings?.[t.imdbId || ''] || state?.ratings?.[t.lib?.id || ''])?.said || "You've watched it" : null) || line || (note ? ltr(note) : null);
  const nothing = ready && (t.isShow && !episodesOf(t).length ? 'No episodes yet' : !file && !canGet ? 'Not on this server' : null);
  const facts = factsOf(t);
  const share = waiting ? Math.max(0.02, job ? shareOf(job) || 0 : 0.98) : place.share;
  return (
    <View style={styles.root}>
      <HeroPicture item={face} link={link} share={share} power={place.done && !waiting ? 0.45 : 1} />
      <Column
        style={styles.column}
        link={link}
        api={column}
        onReady={rest}
        pointerEvents="box-none"
        onLayout={e => {
          colH.current = e.nativeEvent.layout.height;
          rest();
        }}>
        <View style={[hero.words, {height: heroH + GAP}]} nativeID={COL_TOP_ID} collapsable={false}>
          <Name name={t.name} imdb={t.imdbId} />
          {small ? (
            <Text style={hero.small} numberOfLines={1}>
              {small}
            </Text>
          ) : null}
          {waiting ? (
            <Text style={hero.big}>{job ? whenWords(job, know.admin) : 'Almost ready'}</Text>
          ) : (
            <>
              <View style={styles.facts}>
                {t.score ? (
                  <View style={styles.score}>
                    <Icon name="star" size={15} color={colors.star} />
                    <Text style={styles.fact}>{Number(t.score).toFixed(1)}</Text>
                  </View>
                ) : null}
                {facts.map(f => (
                  <Text key={f} style={styles.fact}>
                    {f}
                  </Text>
                ))}
                {place.resume || (!t.isShow && t.length && !place.done && !line) ? <Ends seconds={place.resume ? place.minutes * 60 : t.length} style={styles.fact} /> : null}
              </View>
              {/* (its room is kept until it is known: the name does not jump) */}
              <Animated.View style={[!ready && styles.storyRoom, {opacity: come}]}>
                {t.story ? (
                  <Text style={styles.story} numberOfLines={2}>
                    {t.story}
                  </Text>
                ) : null}
              </Animated.View>
            </>
          )}
          <Acts main={playRef}>
            {first => (
              <>
                {/* one and the same button whatever it says, so that focus stays on it */}
                <Btn
                  uiId="detail.play"
                  ref={first as never}
                  primary
                  icon={waiting || nothing ? undefined : 'play'}
                  label={waiting ? 'Keep browsing' : nothing || (ready ? playWord(t, place, !!asked) : firstWord(card))}
                  busy={asking || eager}
                  dim={!!nothing}
                  hasTVPreferredFocus
                  edgeLeft
                  onFocusChange={on => {
                    onPlay.current = on;
                    onHero(on);
                  }}
                  onPress={() => (waiting ? leave() : sure ? play(place.ep) : setEager(true))}
                />
                {waiting ? (
                  job && job.mine !== false ? <Btn key="stop" uiId="detail.download.cancel" label="Stop" onFocusChange={onHero} onPress={stop} /> : null
                ) : (
                  <>
                    {season ? <Btn key="episodes" uiId="detail.season.open" label="Episodes" onFocusChange={onHero} onPress={() => strip.current?.focus()} /> : null}
                    <Btn key="list" uiId="detail.mylist" label="" icon={listed ? 'check' : 'plus'} onFocusChange={onHero} onPress={() => list(!listed)} />
                    <Btn key="more" uiId="detail.more" label="" icon="more" onFocusChange={onHero} onPress={() => openMore(page)} />
                  </>
                )}
              </>
            )}
          </Acts>
        </View>
        {rows.map((key, i) => (
          <View
            key={key}
            nativeID={colRowId(i)}
            collapsable={false}
            onLayout={e => {
              const {y, height: h} = e.nativeEvent.layout;
              box.set(key, {y, h});
              rest();
            }}>
            {key === 'episodes' ? (
              <Episodes page={page} strip={strip} onSeason={setPicked} onFocus={onEpisodes} holdsFocus={holdsEpisodes} />
            ) : key === 'people' ? (
              <People people={below.people} t={t} onFocus={onPeople} />
            ) : key === 'similar' ? (
              <Row title="More like this" items={below.similar} onSelect={open} onItemFocus={onPoster} rowIndex={i} />
            ) : (
              <Row title={below.series!.title} items={below.series!.items} onSelect={openSeries} onItemFocus={onPoster} rowIndex={i} />
            )}
          </View>
        ))}
        <View style={{height: safeBottom}} />
      </Column>
      <NavRail active={section} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  column: {position: 'absolute', top: 0, left: 0, right: 0},
  facts: {flexDirection: 'row', alignItems: 'center', gap: 16, height: 22, marginTop: 8},
  score: {flexDirection: 'row', alignItems: 'center', gap: 5},
  fact: {...onPicture, color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '600'},
  storyRoom: {minHeight: 52},
  story: {...onPicture, color: colors.text, fontSize: 17, lineHeight: 23, maxWidth: 560, marginTop: 6},
});
