// Downloads: what you asked for. On its way, and when it is there; what could not be had; and what came,
// until it is watched. Live over the socket. What each line says: downloadsPage.ts.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Grid, {GridWaiting} from '../components/Grid';
import NavRail from '../components/NavRail';
import PageHead from '../components/Page';
import {Empty, ErrorState} from '../components/States';
import TitleLine, {lineH} from '../components/TitleLine';
import {api, HeroItem, MyDownload, ProfileState} from '../api';
import {useApp} from '../AppContext';
import {adminWord} from '../authFlow';
import {cancelQuestion} from '../downloadsLogic';
import {failedOf, failedWords, jobName, movingOf, readyOf, ReadyItem, shareOf, whenWords} from '../downloadsPage';
import {useFocusFallback, useListClaim} from '../focus';
import {canNavigate} from '../navLock';
import {goSection} from '../navSection';
import {RootStackParamList} from '../navigation';
import {ActionItem, openActions, openReplace} from '../overlay';
import {isOpen, onMessage} from '../realtime';
import theme, {useTvMetrics} from '../theme';
import {showToast} from '../toast';
import {useRouteShown} from '../useRouteShown';

const {colors, fontSize, spacing} = theme;
const HEAD_H = 73 + 10;
const TITLE_H = 38;
const PIC_W = 56;
const ROW_H = lineH(PIC_W) + 6;
const GAP = 20;
const ALL_H = 56;
const FEW = 6; // on their way, before "All 40"
// A read that failed is asked again after these, the last one over and over.
const AGAIN_MS = [3000, 8000, 20000, 30000];
const FAILED = 'That did not work. Try again in a moment.';

type Jobs = Map<string, MyDownload>;
// What of a download can be seen: news that changes none of it draws nothing.
const looks = (j: MyDownload) => [j.status, whenWords(j), Math.round((shareOf(j) || 0) * 100), j.libraryId, j.seenAt].join('|');

function useMyDownloads(profileId: string, live: boolean) {
  const [jobs, setJobs] = useState<Jobs | null>(null);
  const [progress, setProgress] = useState<ProfileState['progress']>();
  const [failed, setFailed] = useState(false);
  const wait = useRef<{n: number; timer: ReturnType<typeof setTimeout> | null}>({n: 0, timer: null}).current;
  const read = useCallback(async () => {
    if (wait.timer) clearTimeout(wait.timer);
    wait.timer = null;
    try {
      const [list, state] = await Promise.all([api.myDownloads(profileId), api.state(profileId).catch(() => null)]);
      wait.n = 0;
      if (state) setProgress(state.progress);
      setJobs(new Map(list.map(j => [j.id, j])));
      setFailed(false);
    } catch {
      setFailed(true);
      wait.timer = setTimeout(read, AGAIN_MS[Math.min(wait.n++, AGAIN_MS.length - 1)]);
    }
  }, [profileId, wait]);
  const drop = useCallback(
    (id: string) =>
      setJobs(was => {
        if (!was?.has(id)) return was;
        const next = new Map(was);
        next.delete(id);
        return next;
      }),
    [],
  );
  useEffect(() => {
    if (!live) return;
    read();
    const offs = [
      onMessage('download_update', d => {
        const job = d.job as MyDownload | undefined;
        if (!job) return;
        setJobs(was => {
          const old = was?.get(job.id);
          return !was || (old && looks(old) === looks(job)) ? was : new Map(was).set(job.id, job);
        });
      }),
      onMessage('download_removed', d => drop(String(d.id))),
      onMessage('welcome', read), // (the socket was away: what it missed)
    ];
    const poll = setInterval(() => !isOpen() && read(), 15000);
    return () => {
      offs.forEach(off => off());
      clearInterval(poll);
      if (wait.timer) clearTimeout(wait.timer);
      wait.timer = null;
    };
  }, [live, read, drop, wait]);
  return {jobs, progress, failed, read, drop};
}

export default function Downloads({navigation}: NativeStackScreenProps<RootStackParamList, 'Downloads'>) {
  const {profileId} = useApp();
  const {jobs, progress, failed, read, drop} = useMyDownloads(profileId, useIsFocused());
  useRouteShown(!!jobs);
  const [admin, setAdmin] = useState('the admin');
  useEffect(() => {
    let on = true;
    api.serverInfo().then(i => on && setAdmin(adminWord(i.adminName)), () => {});
    return () => {
      on = false;
    };
  }, []);
  const [all, setAll] = useState(false);
  const {width} = useTvMetrics();
  const colW = Math.floor((width - spacing.contentLeft - spacing.pageX - GAP) / 2);

  const {moving, lost, ready} = useMemo(() => {
    const list = [...(jobs?.values() || [])];
    return {moving: movingOf(list), lost: failedOf(list), ready: readyOf(list, progress)};
  }, [jobs, progress]);
  // (the posters are handed on only when one of them changed: progress of the others comes every second)
  const kept = useRef<{key: string; groups: {title: string; items: ReadyItem[]}[]}>({key: '', groups: []});
  const key = ready.map(r => [r.job.id, r.mark, r.progress?.position].join()).join('|');
  if (kept.current.key !== key) kept.current = {key, groups: [{title: 'Ready to watch', items: ready}]};

  // ---- what can be done with one ----
  const page = (j: MyDownload) => {
    if (!j.imdbId || !canNavigate(navigation)) return;
    navigation.push('Detail', {item: {id: j.imdbId, imdbId: j.imdbId, type: j.type === 'show' ? 'show' : 'movie', title: j.title || jobName(j), poster: j.poster || null, source: 'stream'}});
  };
  const play = useCallback(
    (item: HeroItem) => {
      const j = (item as ReadyItem).job;
      if (!canNavigate(navigation)) return;
      if (!j.seenAt) api.downloadSeen(j.id, profileId).catch(() => {});
      // (the library's placeholder is no name)
      const epTitle = j.epTitle && !/^Episode \d+$/.test(j.epTitle) ? j.epTitle : undefined;
      navigation.push('Player', {id: j.libraryId!, title: jobName(j), epTitle});
    },
    [navigation, profileId],
  );
  const stop = (j: MyDownload) => {
    const ask = cancelQuestion(j);
    const cancel = async () => {
      try {
        await api.downloadCancel(j.id, profileId);
        drop(j.id);
        showToast(`Stopped. ${jobName(j)} is not coming.`);
      } catch (e) {
        showToast((e as Error).message || FAILED);
      }
    };
    openActions({title: `Stop getting ${jobName(j)}?`, body: ask.body, items: [{label: ask.keep, onPress: () => {}}, {label: 'Stop', danger: true, uiId: 'downloads.cancel', onPress: cancel}]});
  };
  const forget = async (j: MyDownload) => {
    drop(j.id);
    try {
      await api.downloadDismiss(j.id, profileId);
    } catch {
      read(); // (it is still there: shown again)
    }
  };
  const again = async (j: MyDownload) => {
    try {
      const {infoHash, fileIdx, type, imdbId, title, label, poster, quality} = j;
      const fields = {infoHash, fileIdx, type, imdbId, title, label, poster, quality, sizeBytes: j.sizeBytes || 0, season: j.season || null, episode: j.episode || null, provider: j.provider || null, release: j.release || null, profile: profileId};
      const r = await api.requestDownload(fields);
      if (r.error) throw new Error(r.error);
      showToast(r.alreadyAvailable ? 'It is here already' : `Looking for ${jobName(j)} again`);
      await api.downloadDismiss(j.id, profileId).catch(() => {});
      read();
    } catch (e) {
      showToast((e as Error).message || FAILED);
    }
  };
  const press = (j: MyDownload) => {
    const about: ActionItem[] = j.imdbId ? [{label: 'About this title', uiId: 'downloads.open', onPress: () => page(j)}] : [];
    if (j.status in {pending: 1, approved: 1, downloading: 1, done: 1}) {
      const items = [...about, ...(j.status === 'done' ? [] : [{label: 'Stop getting it', danger: true, onPress: () => stop(j)}])];
      if (items.length) openActions({title: jobName(j), sub: whenWords(j, admin), items});
      return;
    }
    const {replaces: old} = j;
    const name = jobName(j);
    const next: ActionItem[] = old
      ? [{label: 'Choose another', uiId: 'downloads.another', onPress: () => openReplace({libraryId: old.libraryId, title: name, context: {title: name, itemId: old.libraryId}})}]
      : j.infoHash && j.status !== 'declined'
      ? [{label: 'Try again', uiId: 'downloads.retry', onPress: () => again(j)}]
      : [];
    openActions({title: failedWords(j, admin), items: [...next, ...about, {label: 'Take it off this page', uiId: 'downloads.remove', onPress: () => forget(j)}]});
  };

  // ---- the page ----
  const first = useRef(null);
  useFocusFallback(first);
  const few = !all && moving.length > FEW + 2 ? moving.slice(0, FEW) : moving;
  const lines = [...few.map(j => ({j, title: jobName(j), sub: whenWords(j, admin), share: shareOf(j)})), ...lost.map(j => ({j, title: failedWords(j, admin), sub: null, share: null}))];
  const rows = Math.ceil(lines.length / 2);
  // (the page opens on its first line, or without one on the first poster; later nothing takes the focus)
  const claims = useListClaim('downloads', lines.length > 0);
  const onPosters = useRef<boolean | null>(null);
  if (jobs && onPosters.current === null) onPosters.current = !lines.length;
  const headH = HEAD_H + (lines.length ? TITLE_H + rows * ROW_H + (few !== moving ? ALL_H : 0) + 6 : 0);
  const head = (
    <>
      <PageHead title="Downloads" />
      {lines.length ? (
        <View style={styles.moving}>
          <Text style={styles.title}>{few.length ? 'On its way' : 'It did not work out'}</Text>
          <View style={styles.lines}>
            {lines.map(({j, ...words}, i) => (
              <TitleLine key={j.id} ref={i === 0 ? first : undefined} {...words} poster={j.poster} picW={PIC_W} width={colW} titleLines={words.sub ? 1 : 2} edgeLeft={i % 2 === 0} focus={claims(i)} uiId="downloads.row" onPress={() => press(j)} />
            ))}
          </View>
          {few !== moving ? (
            <View style={styles.all}>
              <Btn uiId="downloads.all" small label={`All ${moving.length}`} edgeLeft onPress={() => setAll(true)} />
            </View>
          ) : null}
        </View>
      ) : null}
    </>
  );
  const empty = jobs ? (
    lines.length ? null : (
      <Empty message="Nothing here yet" detail="What you ask Aurora to get shows up here." actionLabel="Find something" onAction={() => goSection(navigation, 'settings', 'movies')} />
    )
  ) : failed ? (
    <ErrorState message="Couldn’t load your downloads" detail="Aurora didn’t answer. It tries again by itself." onAction={read} />
  ) : (
    <GridWaiting />
  );
  return (
    <View style={styles.root}>
      <Grid head={head} headH={headH} groups={kept.current.groups} empty={empty} claim={!!onPosters.current} markOf={markOf} onOpen={play} />
      <NavRail active="settings" />
    </View>
  );
}
const markOf = (item: HeroItem) => (item as ReadyItem).mark;

const styles = StyleSheet.create({
  root: {flex: 1},
  moving: {paddingTop: HEAD_H - 73, paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX},
  title: {height: TITLE_H, color: colors.text, fontSize: fontSize.row, lineHeight: 26, fontWeight: '700', letterSpacing: -0.3},
  lines: {flexDirection: 'row', flexWrap: 'wrap', columnGap: GAP, rowGap: 6, marginLeft: -6},
  all: {height: ALL_H, flexDirection: 'row', alignItems: 'center'},
});
