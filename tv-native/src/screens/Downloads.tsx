// Downloads: what you asked for. On its way, and when it is there; what could not be had; and what came,
// until it is watched (../useMyDownloads.ts). What each line says: downloadsPage.ts.
import React, {memo, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Grid, {GridWaiting} from '../components/Grid';
import NavRail from '../components/NavRail';
import PageHead from '../components/Page';
import {Empty, ErrorState} from '../components/States';
import TitleLine, {lineH} from '../components/TitleLine';
import type {HeroItem, MyDownload} from '../api';
import {useApp} from '../AppContext';
import {failedOf, failedWords, jobName, movingOf, readyOf, ReadyItem, shareOf, whenWords} from '../downloadsPage';
import {afterFocusLeaves, passFocus, useFocusFallback, useListClaim} from '../focus';
import {goSection} from '../navSection';
import {RootStackParamList} from '../navigation';
import {ActionItem, openActions} from '../overlay';
import theme, {useTvMetrics} from '../theme';
import {useAdmin, useDownloadActions, useMyDownloads} from '../useMyDownloads';
import {useRouteShown} from '../useRouteShown';

const {colors, fontSize, spacing} = theme;
const HEAD_H = 73 + 10;
const TITLE_H = 38;
const PIC_W = 56;
const ROW_H = lineH(PIC_W) + 6;
const GAP = 20;
const ALL_H = 56;
const FEW = 6; // on their way, before "All 40"
type Node = {requestTVFocus?: () => void} | null;

export default function Downloads({navigation}: NativeStackScreenProps<RootStackParamList, 'Downloads'>) {
  const {profileId} = useApp();
  const mine = useMyDownloads(profileId, useIsFocused());
  const {jobs, progress, failed, read} = mine;
  useRouteShown(!!jobs);
  const admin = useAdmin();
  const act = useDownloadActions(navigation, profileId, mine);
  const [all, setAll] = useState<string | null>(null); // (the first of those that came with "All 40": it has the focus)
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
  const play = useCallback((item: HeroItem) => act.play((item as ReadyItem).job), [act]);
  const press = useCallback(
    (j: MyDownload) => {
      const about: ActionItem[] = j.imdbId ? [{label: 'Details', uiId: 'downloads.open', onPress: () => act.page(j)}] : [];
      if (j.status in {pending: 1, approved: 1, downloading: 1, done: 1}) {
        const items = [...about, ...(j.status === 'done' ? [] : [{label: 'Stop getting it', danger: true, onPress: () => act.stop(j)}])];
        if (items.length) openActions({title: jobName(j), sub: whenWords(j, admin), items});
        return;
      }
      const again = act.again(j);
      openActions({title: failedWords(j, admin), items: [...(again ? [again] : []), ...about, {label: 'Take it off this page', uiId: 'downloads.remove', onPress: () => afterFocusLeaves(() => act.forget(j))}]});
    },
    [act, admin],
  );

  // ---- the page ----
  const few = !all && moving.length > FEW + 2 ? moving.slice(0, FEW) : moving;
  const lines = [...few, ...lost];
  const rows = Math.ceil(lines.length / 2);
  // A line that goes (it landed, it was stopped or taken off) gives the focus to the one after it.
  const nodes = useRef(new Map<string, Node>()).current;
  const order = useRef<string[]>([]);
  useEffect(() => {
    order.current = lines.map(j => j.id);
  });
  const nodeOf = useCallback(
    (id: string, n: Node) => {
      if (n) return void nodes.set(id, n);
      const at = order.current.indexOf(id);
      const near = [...order.current.slice(at + 1), ...order.current.slice(0, at).reverse()];
      passFocus(nodes.get(id), () => nodes.get(near.find(x => nodes.has(x)) || '') || null);
      nodes.delete(id);
    },
    [nodes],
  );
  const first = useMemo(
    () => ({
      get current(): Node {
        return nodes.get(order.current[0]) || null;
      },
    }),
    [nodes],
  );
  useFocusFallback(first);
  // (the page opens on its first line, or without one on the first poster; later nothing takes the focus)
  const claims = useListClaim('downloads', lines.length > 0);
  const onPosters = useRef<boolean | null>(null);
  if (jobs && onPosters.current === null) onPosters.current = !lines.length;
  const fromPosters = !!onPosters.current && ready.length > 0;
  const headH = HEAD_H + (lines.length ? TITLE_H + rows * ROW_H + (few !== moving ? ALL_H : 0) + 6 : 0);
  const head = (
    <>
      <PageHead title="Downloads" />
      {lines.length ? (
        <View style={styles.moving}>
          <Text style={styles.title}>{few.length ? 'On its way' : 'It did not work out'}</Text>
          <View style={styles.lines}>
            {lines.map((j, i) => (
              <JobLine key={j.id} nodeOf={nodeOf} j={j} lost={i >= few.length} admin={admin} width={colW} edgeLeft={i % 2 === 0} focus={(claims(i) && !fromPosters) || j.id === all} onPress={press} />
            ))}
          </View>
          {few !== moving ? (
            <View style={styles.all}>
              <Btn uiId="downloads.all" small label={`All ${moving.length}`} edgeLeft onPress={() => setAll(moving[FEW].id)} />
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

// (one that moves by a percent draws its own line, not the others)
type JobLineProps = {j: MyDownload; lost: boolean; admin: string; width: number; edgeLeft: boolean; focus: boolean; onPress: (j: MyDownload) => void; nodeOf: (id: string, n: Node) => void};
const JobLine = memo(function JobLine({j, lost, admin, onPress, nodeOf, ...line}: JobLineProps) {
  const ref = useCallback((n: unknown) => nodeOf(j.id, n as Node), [nodeOf, j.id]);
  const words = lost ? {title: failedWords(j, admin), sub: null, share: null} : {title: jobName(j), sub: whenWords(j, admin), share: shareOf(j)};
  return <TitleLine ref={ref} {...line} {...words} poster={j.poster} picW={PIC_W} titleLines={lost ? 2 : 1} uiId="downloads.row" onPress={() => onPress(j)} />;
});

const styles = StyleSheet.create({
  root: {flex: 1},
  moving: {paddingTop: HEAD_H - 73, paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX},
  title: {height: TITLE_H, color: colors.text, fontSize: fontSize.row, lineHeight: 26, fontWeight: '700', letterSpacing: -0.3},
  lines: {flexDirection: 'row', flexWrap: 'wrap', columnGap: GAP, rowGap: 6, marginLeft: -6},
  all: {height: ALL_H, flexDirection: 'row', alignItems: 'center'},
});
