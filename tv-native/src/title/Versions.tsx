// The one door to every copy of a film or an episode. What is here comes first, ticked where Play goes;
// pressing another plays it, and it stays the choice on every device. Under it a few plain ones to get,
// and every file for who wants to look.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, FlatList, StyleSheet, Text, View} from 'react-native';
import Focusable from '../components/Focusable';
import Icon, {IconName} from '../components/Icon';
import Line from '../components/Line';
import Sheet, {LIST_FADE, Say, sheetStyles} from '../components/Sheet';
import Words from '../components/Words';
import type {Copy, Stream} from '../api';
import {closeOverlay, openPanel} from '../overlay';
import {isEarly} from '../releaseWords';
import theme from '../theme';
import CopyWords from './CopyWords';
import {copiesOf, Ep, epCode, fileOf} from './data';
import {copySays, fileRows, FileRow, HERE, sharpWords} from './formats';
import {jobOf, plainChoices, warnWords} from './get';
import {EARLY_WORDS, TitlePage} from './usePage';
import {useFound} from './useTitle';

const WIDE = 480; // (a version says a lot: its panel is wider than a menu)

/** What a group of versions is, with its icon. */
const Head = ({icon, count, children}: {icon: IconName; count?: number; children: string}) => (
  <View style={styles.head}>
    <Icon name={icon} size={16} color={theme.colors.textDim} />
    <Text style={styles.headWords}>{children}</Text>
    {count ? <Text style={[styles.headWords, styles.count]}>{count}</Text> : null}
  </View>
);

/** One version as a line of the panel: plain on it, white while it holds focus. */
type CopyLineProps = Omit<React.ComponentProps<typeof CopyWords>, 'lit' | 'children'> & {uiId: string; end: IconName | null; focus?: boolean; onPress: () => void};
const CopyLine = ({uiId, end, focus, onPress, ...copy}: CopyLineProps) => (
  <Focusable
    noScale
    uiId={uiId}
    hasTVPreferredFocus={focus}
    accessibilityLabel={copySays(copy.copy, copy.name, copy.warn, copy.file)}
    onPress={onPress}
    style={styles.copy}
    invert={ink => {
      const lit = ink === theme.colors.bg;
      return (
        <CopyWords {...copy} lit={lit}>
          <View style={styles.end}>{end ? <Icon name={end} size={19} color={end !== 'check' ? ink : lit ? '#0a7a4b' : theme.colors.good} /> : null}</View>
        </CopyWords>
      );
    }}
  />
);

/** `all`: at every file at once, for when nothing fits by itself. */
export const openVersions = (page: TitlePage, ep: Ep | null, all = false) => openPanel(<Versions page={page} ep={ep} all={all} />);

function Versions({page, ep, all}: {page: TitlePage; ep: Ep | null; all: boolean}) {
  const {t} = page;
  const here = copiesOf(t, ep);
  const used = fileOf(t, ep)?.id;
  const sources = page.canGet && !page.kids;
  const found = useFound(t, ep, sources);
  const [files, setFiles] = useState(all);
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  useEffect(() => () => void (live.current = false), []);
  const choices = useMemo(() => (found ? plainChoices(found.streams, here) : []), [found]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = async (c: Copy) => {
    if (busy) return;
    setBusy(true);
    await page.choose(ep, c);
    if (!live.current) return; // (Back meanwhile: Play means it from now on, and nothing starts by itself)
    closeOverlay();
    page.playFile(c.id, ep);
  };
  const get = (s: Stream) => {
    closeOverlay();
    page.fetch(ep, s);
  };

  const name = ep ? `${t.name}, ${epCode(ep)}` : t.name;
  return (
    <>
      <Sheet title="Versions" sub={name} width={WIDE} onClose={closeOverlay}>
        {here.length ? <Head icon="play">{HERE}</Head> : null}
        {here.map(c => {
          const on = c.id === used;
          const what = on ? 'Play uses this one' : 'Play this one';
          return <CopyLine key={c.id} uiId="detail.source.play" copy={c} name={what} file={c.fileName} end={on ? 'check' : null} focus={on} onPress={() => pick(c)} />;
        })}
        {sources ? <Head icon="download">{here.length ? 'Get another' : 'Get one'}</Head> : null}
        {sources && !found ? (
          <>
            <ActivityIndicator color={theme.colors.text} style={styles.wait} />
            {here.length ? null : <Line label="Looking" focus off />}
          </>
        ) : null}
        {found && jobOf(t, page.jobs, ep) ? <Say faint>One is on its way already.</Say> : null}
        {choices.map(({s, label}, i) => (
          <CopyLine key={label} uiId="detail.source.download" copy={s} name={label} best={!!s.recommended} end="download" focus={!here.length && !i && !files} onPress={() => get(s)} />
        ))}
        {found && !choices.length ? <Say faint>{found.failed ? "The search didn't answer. Try again in a moment." : found.release?.line || 'Nothing else fits right now.'}</Say> : null}
        {found?.streams.length ? (
          <Line uiId="detail.sources" label="All files, with every detail" value={String(found.streams.length)} focus={!here.length && !choices.length && !files} onPress={() => setFiles(true)} />
        ) : found && !here.length ? (
          <Line label="All right" focus onPress={closeOverlay} />
        ) : null}
      </Sheet>
      {files && found?.streams.length ? <AllFiles page={page} ep={ep} name={name} streams={found.streams} onGet={get} onClose={all ? closeOverlay : () => setFiles(false)} /> : null}
    </>
  );
}

const nameOf = (s: Stream) => s.release || s.filename || 'A file without a name';
const best = (s: Stream) => (s.recommended ? 'The best choice' : null);
const FileLine = React.memo(function FileLine({s, focus, onPress}: {s: Stream; focus: boolean; onPress: (s: Stream) => void}) {
  return (
    <CopyLine
      uiId="detail.source.pick"
      copy={{...s, seeders: s.seeders || 0}}
      name={best(s)}
      best={!!s.recommended}
      file={nameOf(s)}
      warn={warnWords(s)}
      bad={isEarly(s) || !!s.badHere}
      end="arrow"
      focus={focus}
      onPress={() => onPress(s)}
    />
  );
});

function AllFiles({page, ep, name, streams, onGet, onClose}: {page: TitlePage; ep: Ep | null; name: string; streams: Stream[]; onGet: (s: Stream) => void; onClose: () => void}) {
  const [only, setOnly] = useState<string | null>(null);
  const [file, setFile] = useState<Stream | null>(null);
  const words = useMemo(() => sharpWords(streams).map(({q, label}) => ({id: q, label})), [streams]);
  const rows = useMemo(() => fileRows(streams, only), [streams, only]);
  const first = rows.findIndex(r => 'file' in r);
  const back = useCallback(() => setFile(null), []);
  return (
    <>
      <Sheet title="All files" sub={name} width={WIDE} own onClose={onClose}>
        {words.length ? <Words uiId="detail.sources.fold" words={words} on={only || ''} onPick={setOnly} edgeLeft={false} inset={13} /> : null}
        <FlatList
          key={only || ''}
          data={rows}
          keyExtractor={keyOf}
          style={styles.files}
          contentContainerStyle={sheetStyles.body}
          showsVerticalScrollIndicator={false}
          fadingEdgeLength={LIST_FADE}
          initialNumToRender={6}
          windowSize={7}
          renderItem={({item, index}) => ('head' in item ? <Head icon="film" count={item.count}>{item.head}</Head> : <FileLine s={item.file} focus={only == null && index === first} onPress={setFile} />)}
        />
      </Sheet>
      {file ? (
        <Sheet title={nameOf(file)} width={WIDE} onClose={back}>
          <View style={styles.about}>
            <CopyWords copy={{...file, seeders: file.seeders || 0}} name={best(file)} best={!!file.recommended} warn={warnWords(file)} bad={isEarly(file) || !!file.badHere} />
          </View>
          {isEarly(file) ? <Say faint>{EARLY_WORDS}</Say> : null}
          <Line uiId="detail.source.download" icon="download" label={isEarly(file) ? 'Get it anyway' : 'Get this one'} focus onPress={() => onGet(file)} />
          <Line
            uiId="detail.source.play"
            icon="play"
            label="Play without waiting"
            sub="It may stop now and then"
            onPress={() => {
              closeOverlay();
              page.stream(ep, file, streams);
            }}
          />
        </Sheet>
      ) : null}
    </>
  );
}

const keyOf = (r: FileRow, i: number) => ('head' in r ? r.head : `${r.file.infoHash}${r.file.fileIdx}${i}`);

const PAD = 13 - theme.focus.borderWidth;
const styles = StyleSheet.create({
  wait: {alignSelf: 'flex-start', marginVertical: 14},
  files: {height: 380},
  head: {flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, marginBottom: 2},
  headWords: {color: theme.colors.textDim, fontSize: 15, lineHeight: 20, fontWeight: '600'},
  count: {color: theme.colors.textFaint},
  // (as a line of any panel: the white reaches 13 past the words)
  copy: {marginHorizontal: -13, flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: PAD, paddingVertical: 9, borderRadius: 13},
  end: {width: 20, alignSelf: 'center', alignItems: 'center'},
  about: {flexDirection: 'row', gap: 12, marginTop: 4, marginBottom: 12},
});
