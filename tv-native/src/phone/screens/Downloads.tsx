// Downloads: what is on this device. "Download" means that everywhere in Aurora (js/screens/downloads.js).
//   Getting ready    what Aurora is still fetching, on the server, and what could not be had. What has come
//                    is on Home ("Ready to watch"), never here: a poster on this page would say it is on the
//                    phone. Only one that comes while you look stays as a line until you leave.
//   On this device   what is coming onto it, and the copies (../offline/Here.tsx)
// Without a connection only the second is here.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import {api, HeroItem, MyDownload} from '../../api';
import {useApp} from '../../AppContext';
import {failedOf, failedWords, jobName, movingOf, shareOf, whenWords} from '../../downloadsPage';
import {canNavigate} from '../../navLock';
import {closeOverlay, openPanel} from '../../overlay';
import {connect} from '../../realtime';
import {showToast} from '../../toast';
import {useAdmin, useDownloadActions, useMyDownloads} from '../../useMyDownloads';
import {pushPhone, usePNav} from '../nav';
import {choose} from '../offline/choose';
import {coverOf, HereItem, hereOf} from '../offline/hereRules';
import {HereHead, menuHere, openHere, useFree, watchedOf} from '../offline/Here';
import {copyLines} from '../offline/lines';
import {useAway} from '../offline/reach';
import {copyName, noteOf} from '../offline/rules';
import {noteFromServer, offlineAvailable, Saved, saveItemOf, saveOffline, useOffline} from '../offline/store';
import {openTrip} from '../offline/Trip';
import {toggleWish} from '../offline/wishAsk';
import {addWish, removeWish, useWishes, wishOf} from '../offline/wishes';
import {wishesAlone, wishName, wishNote} from '../offline/wishRules';
import {onReselect, useTab} from '../tabs';
import Btn, {IconBtn} from '../ui/Btn';
import Empty from '../ui/Empty';
import Grid, {BoneGrid, GridList} from '../ui/Grid';
import Head from '../ui/Head';
import Line from '../ui/Line';
import Menu, {MenuLines} from '../ui/Menu';
import {Trouble} from '../ui/Note';
import TitleLine from '../ui/TitleLine';
import Top, {useTop} from '../ui/Top';
import {colors, space, type} from '../theme';

const FEW = 6; // getting ready, before "All 40"; two above what is on the phone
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
    if (progress) noteFromServer(progress);
  }, [progress]);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), PATIENCE_MS);
    return () => clearTimeout(t);
  }, []);

  const mine = useMemo(() => [...(jobs?.values() || [])], [jobs]);
  const lost = useMemo(() => failedOf(mine), [mine]);
  const done = useKept(
    saved.filter(c => c.state === 'done'),
    c => [c.id, c.position, c.finishedAt],
  );
  const here = useMemo(() => hereOf(done, progress), [done, progress]);
  const free = useFree(done.length);

  // ---- what Aurora is still getting, and what comes onto this phone ----
  type Row = {key: string; title: string; poster?: string | null; note: string; share: number | null; uiId?: string; open?: () => void; lines: () => MenuLines};
  const wanted = (j: MyDownload) => ({type: j.type === 'show' ? ('show' as const) : ('movie' as const), imdbId: j.imdbId || '', season: j.season, episode: j.episode, jobId: j.id, title: jobName(j), showTitle: j.type === 'show' ? j.title : undefined, poster: j.poster});
  // (this phone waits for exactly this one: "Download" was pressed before it was there)
  const waitingFor = (j: MyDownload) => {
    const w = wishOf(wanted(j));
    return w?.scope === 'title' ? w : null;
  };
  const unwish = (j: MyDownload, only?: 'failed') => {
    const w = waitingFor(j);
    if (w && (!only || w.state === only)) removeWish(w.id);
  };
  const going = movingOf(mine);
  const watched = useRef(new Set<string>()).current; // seen on its way during this visit
  going.forEach(j => watched.add(j.id));
  const landed = mine.filter(j => watched.has(j.id) && j.status === 'done' && j.libraryId && !wishOf(wanted(j)) && !saved.some(c => c.id === j.libraryId));
  const spoken = [...going, ...lost, ...mine.filter(j => j.status === 'canceled' && j.canceledBy === 'self')];
  const alone = away ? [] : wishesAlone(wishes, spoken);
  const wishRow = (w: (typeof wishes)[number]): Row => ({key: w.id, title: wishName(w), poster: w.poster, note: wishNote(w), share: null, lines: () => [{icon: 'close', label: 'Stop', uiId: 'download.unwish', onPress: () => removeWish(w.id)}]});
  const getting: Row[] = away
    ? []
    : [
        ...landed.map(j => ({
          key: j.id,
          title: jobName(j),
          poster: j.poster,
          note: 'Ready, plays with internet',
          share: null,
          uiId: 'downloads.play',
          open: () => act.play(j),
          lines: (): MenuLines => [
            {icon: 'play', label: 'Play', uiId: 'downloads.play', onPress: () => act.play(j)},
            offlineAvailable() && {icon: 'downloadDevice', label: 'Download', sub: 'To watch without internet', uiId: 'downloads.save', onPress: () => bring(j.libraryId!, profileId)},
            !!j.imdbId && {icon: 'info', label: 'Details', uiId: 'downloads.open', onPress: () => act.page(j)},
          ],
        })),
        ...going.map(j => {
          const w = waitingFor(j);
          const waits = !!w && w.state !== 'failed';
          const when = whenWords(j, admin);
          return {
            key: j.id,
            title: jobName(j),
            poster: j.poster,
            note: !waits ? when : when.endsWith('.') ? `${when} Then it downloads.` : `${when}, then it downloads`,
            share: shareOf(j),
            uiId: 'downloads.open',
            open: j.imdbId ? () => act.page(j) : undefined,
            lines: (): MenuLines => [
              offlineAvailable() && !!j.imdbId && !wishOf(wanted(j)) && {icon: 'downloadDevice', label: "Download when it's ready", sub: 'To watch without internet', uiId: 'downloads.offline.wish', onPress: () => toggleWish(wanted(j), jobName(j))},
              !!j.imdbId && {icon: 'info', label: 'Details', uiId: 'downloads.open', onPress: () => act.page(j)},
              waits && {icon: 'close', label: "Don't download it after", uiId: 'download.unwish', onPress: () => unwish(j)},
              j.status !== 'done' && {icon: 'close', label: 'Stop getting it', uiId: 'downloads.cancel', onPress: () => act.stop(j, () => unwish(j))},
            ],
          };
        }),
        ...alone.filter(w => w.scope === 'title').map(wishRow),
      ];
  const coming: Row[] = [
    ...saved.filter(c => c.state !== 'done').map(c => ({key: c.id, title: copyName(c), poster: coverOf(c), note: noteOf(c), share: (c.state === 'preparing' ? c.made : c.pct) || null, lines: () => copyLines(c)})),
    ...alone.filter(w => w.scope !== 'title').map(wishRow),
  ];
  const dead = away ? [] : lost;
  const [all, setAll] = useState(false);
  // (what is on the phone is what this page is for: it is never pushed off the first screen)
  const some = here.length || coming.length ? 2 : FEW;
  const few = !all && getting.length > some + 1 ? getting.slice(0, some) : getting;

  // ---- the posters: what is on this phone ----
  const press = useCallback((i: HeroItem) => openHere(i as HereItem, play, progress), [progress]);
  const menu = useCallback((i: HeroItem) => menuHere(i as HereItem, play, progress), [progress]);

  // ---- the page ----
  const known = !!jobs || failed || (waited && saved.length > 0);
  const nothing = known && !getting.length && !dead.length && !coming.length && !here.length;
  const again = () => {
    connect();
    read();
  };
  // (asked for once more: this phone waits for it again too)
  const againOf = (j: MyDownload) => {
    const way = act.again(j);
    const w = waitingFor(j);
    if (!way || w?.state !== 'failed' || j.replaces) return way;
    return {...way, onPress: () => (way.onPress(), void addWish(wanted(j), w.quality).catch(() => {}))};
  };
  const find = () => canNavigate(nav as never) && nav.push('Browse', {kind: 'movie'});
  return (
    <View style={s.root}>
      <Grid
        listRef={list}
        items={known ? here : undefined}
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
                <Empty title="Can't reach Aurora" text="It tries again by itself." action={{label: 'Try again', uiId: 'saved.rest.retry', onPress: again}} />
              ) : (
                <Empty title="Nothing on this device yet" text="Download a movie or an episode and it plays here, even without internet." action={{label: 'Find something', uiId: 'downloads.find', onPress: find}} />
              )
            ) : (
              <>
                {away ? <Trouble left text={`${away === 'line' ? 'No connection' : "Can't reach Aurora"}. What's on this device still plays.`} uiId="saved.rest.retry" onAgain={again} /> : null}
                {getting.length ? (
                  <View style={s.part}>
                    <Text style={[type.row, s.over]} accessibilityRole="header">
                      Getting ready
                    </Text>
                    <Lines rows={few} />
                    {few !== getting ? <Btn small quiet uiId="downloads.all" label={`All ${getting.length}`} onPress={() => setAll(true)} style={s.all} /> : null}
                  </View>
                ) : null}
                {dead.length ? (
                  <View style={s.part}>
                    {dead.map(j => (
                      <Lost
                        key={j.id}
                        text={failedWords(j, admin)}
                        again={againOf(j)}
                        onForget={() => {
                          unwish(j, 'failed');
                          act.forget(j);
                        }}
                      />
                    ))}
                  </View>
                ) : null}
                <HereHead items={here} free={free} watched={watchedOf(here, progress)}>
                  <Lines rows={coming} />
                  {here.length || coming.length ? null : <Text style={type.small}>Nothing yet. What you download plays here, even without internet.</Text>}
                </HereHead>
              </>
            )}
          </>
        }
      />
      <Top bar={top} title="Downloads" />
    </View>
  );
}
const wordsOf = (i: HeroItem) => (i as HereItem).mark;

/** On its way, a line each: a press opens its page, or plays what has come; hold it, or its dots, for the rest. */
const Lines = ({rows}: {rows: {key: string; title: string; poster?: string | null; note: string; share: number | null; uiId?: string; open?: () => void; lines: () => MenuLines}[]}) => (
  <>
    {rows.map(({key, title, note, lines, open, ...r}) => (
      <TitleLine key={key} {...r} title={title} sub={note} onPress={open} onLongPress={() => more(title, lines())} style={s.row} right={<IconBtn icon="more" says={`More about ${title}`} uiId="downloads.more" onPress={() => more(title, lines())} style={s.dots} />} />
    ))}
  </>
);

const bring = async (id: string, profileId: string) => {
  try {
    const item = await api.item(id, profileId);
    await saveOffline(saveItemOf(item), choose);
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
});
