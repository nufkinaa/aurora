// Downloads, one page: what is on its way (from the server, onto this phone, or waited for), what could not
// be had, what came and waits to be watched, and what is on this phone (../offline/Here.tsx).
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import {api, HeroItem, MyDownload} from '../../api';
import {useApp} from '../../AppContext';
import {failedOf, failedWords, jobName, movingOf, readyOf, ReadyItem, shareOf, whenWords} from '../../downloadsPage';
import {canNavigate} from '../../navLock';
import {closeOverlay, openPanel} from '../../overlay';
import {connect} from '../../realtime';
import {showToast} from '../../toast';
import {useAdmin, useDownloadActions, useMyDownloads} from '../../useMyDownloads';
import {pushPhone, usePNav} from '../nav';
import {chooseQuality} from '../offline/choose';
import {code, coverOf, HereItem, hereOf} from '../offline/hereRules';
import {hereGroup, menuHere, openHere, useFree, watchedOf} from '../offline/Here';
import {copyLines} from '../offline/lines';
import {useAway} from '../offline/reach';
import {copyName, noteOf} from '../offline/rules';
import {noteFinishedFromServer, offlineAvailable, Saved, saveItemOf, saveOffline, useOffline} from '../offline/store';
import {openTrip} from '../offline/Trip';
import {toggleWish} from '../offline/wishAsk';
import {removeWish, useWishes, wishOf} from '../offline/wishes';
import {wishName, wishNote} from '../offline/wishRules';
import {onReselect, useTab} from '../tabs';
import Btn, {IconBtn} from '../ui/Btn';
import Empty from '../ui/Empty';
import Grid, {BoneGrid, Group, GridList} from '../ui/Grid';
import Head from '../ui/Head';
import Line from '../ui/Line';
import Menu, {MenuLines} from '../ui/Menu';
import {Trouble} from '../ui/Note';
import TitleLine from '../ui/TitleLine';
import Top, {useTop} from '../ui/Top';
import {colors, space, type} from '../theme';

const FEW = 6; // on their way, before "All 40"
const PATIENCE_MS = 1200; // (a slow server does not keep back what is here)

const play = (c: Saved) => pushPhone('OfflinePlayer', {id: c.id});
const more = (title: string, lines: MenuLines) => openPanel(<Menu title={title} lines={lines} onClose={closeOverlay} />);
/** The same list as before while nothing one can see has changed: news comes every second. */
function useKept<T>(list: T[], key: (i: T) => unknown[]): T[] {
  const now = list.map(i => key(i).join()).join('|');
  const kept = useRef({key: now, list});
  if (kept.current.key !== now) kept.current = {key: now, list};
  return kept.current.list;
}

export default function Downloads() {
  const nav = usePNav();
  const {profileId} = useApp();
  const tab = useTab();
  const asked = useMyDownloads(profileId, useIsFocused() && (tab === 'downloads' || nav.canGoBack()));
  const {jobs, progress, failed, read} = asked;
  const act = useDownloadActions(nav, profileId, asked);
  const admin = useAdmin();
  const saved = useOffline();
  const wishes = useWishes();
  const away = useAway();
  const top = useTop();
  const list = useRef<GridList>(null);
  useEffect(() => onReselect(t => t === 'downloads' && list.current?.scrollToOffset({offset: 0, animated: true})), []);
  useEffect(() => {
    if (progress) noteFinishedFromServer(progress);
  }, [progress]);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), PATIENCE_MS);
    return () => clearTimeout(t);
  }, []);

  const mine = useMemo(() => [...(jobs?.values() || [])], [jobs]);
  const lost = useMemo(() => failedOf(mine), [mine]);
  const ready = useKept(useMemo(() => readyOf(mine, progress), [mine, progress]), i => [i.job.id, i.mark, i.progress?.position]);
  const done = useKept(
    saved.filter(c => c.state === 'done'),
    c => [c.id, c.position, c.finishedAt],
  );
  const here = useMemo(() => hereOf(done, progress), [done, progress]);
  const free = useFree(done.length);

  // ---- what is on its way ----
  type Row = {key: string; title: string; poster?: string | null; note: string; share: number | null; lines: () => MenuLines};
  const wanted = (j: MyDownload) => ({type: j.type === 'show' ? ('show' as const) : ('movie' as const), imdbId: j.imdbId!, season: j.season, episode: j.episode, jobId: j.id, title: jobName(j), showTitle: j.type === 'show' ? j.title : undefined, poster: j.poster});
  const moving: Row[] = [
    ...saved.filter(c => c.state !== 'done').map(c => ({key: c.id, title: copyName(c), poster: coverOf(c), note: noteOf(c), share: c.pct || null, lines: () => copyLines(c)})),
    ...movingOf(mine).map(j => ({
      key: j.id,
      title: jobName(j),
      poster: j.poster,
      note: whenWords(j, admin),
      share: shareOf(j),
      lines: (): MenuLines => [
        offlineAvailable() && !!j.imdbId && !wishOf(wanted(j)) && {icon: 'downloadDevice', label: "Download when it's ready", sub: 'Onto this device', uiId: 'downloads.offline.wish', onPress: () => toggleWish(wanted(j), jobName(j))},
        !!j.imdbId && {icon: 'info', label: 'About this title', uiId: 'downloads.open', onPress: () => act.page(j)},
        j.status !== 'done' && {icon: 'close', label: 'Stop getting it', uiId: 'downloads.cancel', onPress: () => act.stop(j)},
      ],
    })),
    ...wishes
      .filter(w => !w.parentId && w.state !== 'ready')
      .map(w => ({key: w.id, title: wishName(w), poster: w.poster, note: wishNote(w), share: null, lines: (): MenuLines => [{icon: 'close', label: 'Stop', uiId: 'download.unwish', onPress: () => removeWish(w.id)}]})),
  ];
  const [all, setAll] = useState(false);
  const few = !all && moving.length > FEW + 2 ? moving.slice(0, FEW) : moving;

  // ---- the posters: what came, and what is on this phone ----
  const press = useCallback((i: HeroItem) => ('job' in i ? act.play((i as ReadyItem).job) : openHere(i as HereItem, play, progress)), [act, progress]);
  const menu = useCallback(
    (i: HeroItem) => {
      if (!('job' in i)) return menuHere(i as HereItem, play, progress);
      const {job: j, mark} = i as ReadyItem;
      const several = / episodes$/.test(mark || '');
      more(i.title, [
        {icon: 'play', label: several ? `Play ${code(j)}` : 'Play', uiId: 'downloads.play', onPress: () => act.play(j)},
        !!j.imdbId && {icon: 'info', label: 'About this title', uiId: 'downloads.open', onPress: () => act.page(j)},
        offlineAvailable() && !several && {icon: 'downloadDevice', label: 'Download to this device', uiId: 'downloads.save', onPress: () => bring(j.libraryId!, profileId)},
      ]);
    },
    [act, progress, profileId],
  );
  const groups = useMemo(
    (): Group[] => [
      {key: 'ready', items: ready, head: ready.length ? <Text style={[type.row, s.title]} accessibilityRole="header">Ready to watch</Text> : null},
      hereGroup(here, {free, watched: watchedOf(here, progress)}),
    ],
    [ready, here, free, progress],
  );

  // ---- the page ----
  const known = !!jobs || failed || (waited && saved.length > 0);
  const nothing = known && !moving.length && !lost.length && !ready.length && !here.length;
  const again = () => {
    connect();
    read();
  };
  const find = () => canNavigate(nav as never) && nav.push('Browse', {kind: 'movie'});
  return (
    <View style={s.root}>
      <Grid
        listRef={list}
        groups={known ? groups : []}
        words={wordsOf}
        more
        onPress={press}
        onMenu={menu}
        onScroll={top.onScroll}
        header={
          <>
            <Head title="Downloads" right={offlineAvailable() && !away ? <Btn small uiId="downloads.trip" label="Fill up for a trip" onPress={openTrip} /> : null} />
            {!known ? (
              <BoneGrid />
            ) : nothing ? (
              away ? (
                <Empty title="No connection" text="Nothing is on this device yet. What you download plays here, even without internet." action={{label: 'Try again', uiId: 'saved.rest.retry', onPress: again}} />
              ) : !jobs ? (
                <Empty title="Couldn't load your downloads" text="Aurora didn't answer. It tries again by itself." action={{label: 'Try again', uiId: 'saved.rest.retry', onPress: again}} />
              ) : (
                <Empty title="Nothing here yet" text="Download a film or an episode and it plays here, even without internet." action={{label: 'Find something', uiId: 'downloads.find', onPress: find}} />
              )
            ) : (
              <>
                {away ? <Trouble left text={`${away === 'line' ? 'No connection' : "Can't reach Aurora"}. What's on this device still plays.`} uiId="saved.rest.retry" onAgain={again} /> : null}
                {moving.length ? (
                  <View style={s.part}>
                    <Text style={[type.row, s.over]} accessibilityRole="header">
                      On its way
                    </Text>
                    {few.map(({key, title, note, lines, ...r}) => (
                      <TitleLine key={key} {...r} title={title} sub={note} style={s.row} right={<IconBtn icon="more" says={`More about ${title}`} uiId="downloads.more" onPress={() => more(title, lines())} style={s.dots} />} />
                    ))}
                    {few !== moving ? <Btn small quiet uiId="downloads.all" label={`All ${moving.length}`} onPress={() => setAll(true)} style={s.all} /> : null}
                  </View>
                ) : null}
                {lost.length ? (
                  <View style={s.part}>
                    {lost.map(j => (
                      <Lost key={j.id} text={failedWords(j, admin)} again={act.again(j)} onForget={() => act.forget(j)} />
                    ))}
                  </View>
                ) : null}
              </>
            )}
          </>
        }
      />
      <Top bar={top} title="Downloads" />
    </View>
  );
}
const wordsOf = (i: HeroItem) => (i as ReadyItem | HereItem).mark;

const bring = async (id: string, profileId: string) => {
  try {
    const item = await api.item(id, profileId);
    await saveOffline(saveItemOf(item), chooseQuality());
  } catch {
    showToast("That didn't work. Try again.");
  }
};

/** One that could not be had: a line, and what can be done about it. */
const Lost = ({text, again, onForget}: {text: string; again: {label: string; uiId: string; onPress: () => void} | null; onForget: () => void}) => (
  <Line
    label={text}
    style={s.lost}
    right={
      <View style={s.ways}>
        {again ? <Btn small quiet {...again} /> : null}
        <IconBtn icon="close" small says="Take this off the page" uiId="downloads.remove" onPress={onForget} style={s.dots} />
      </View>
    }
  />
);

const s = StyleSheet.create({
  root: {flex: 1},
  part: {paddingHorizontal: space.page, marginTop: 8, marginBottom: 14},
  over: {marginBottom: 8},
  row: {minHeight: 92},
  dots: {marginRight: -13},
  all: {alignSelf: 'flex-start', marginLeft: -12, marginTop: 4},
  lost: {minHeight: 60, paddingVertical: 6, gap: 4, borderBottomColor: colors.line},
  ways: {flexDirection: 'row', alignItems: 'center'},
  title: {paddingHorizontal: space.page, paddingTop: 14, marginBottom: 12},
});
