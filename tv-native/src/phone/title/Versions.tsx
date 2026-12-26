// The one door to every copy of a film or an episode. What is here comes first, ticked where Play goes: a
// press moves the tick, and it stays there on every device. Under it a few plain ones to get, and every
// file for who wants to look.
import React, {useCallback, useMemo, useState} from 'react';
import {FlatList, StyleSheet, Text, View} from 'react-native';
import type {Copy, Stream} from '../../api';
import {closeOverlay, openActions, openPanel} from '../../overlay';
import {isEarly} from '../../releaseWords';
import CopyWords from '../../title/CopyWords';
import {copiesOf, Ep, epCode, fileOf, progressOf} from '../../title/data';
import {copySays, fileRows, FileRow, HERE, sharpWords} from '../../title/formats';
import {jobOf, plainChoices, warnWords} from '../../title/get';
import {EARLY_WORDS, TitlePage} from '../../title/usePage';
import {Found, useFound} from '../../title/useTitle';
import {phoneNative} from '../native';
import Bone from '../ui/Bone';
import Btn, {IconBtn} from '../ui/Btn';
import Icon, {IconName} from '../ui/Icon';
import Sheet, {useCloseSheet, useSheetEnd} from '../ui/Sheet';
import Tap from '../ui/Tap';
import Words from '../ui/Words';
import {colors, size, type} from '../theme';

/** What a group of versions is, with its icon. */
const Head = ({icon, count, children}: {icon: IconName; count?: number; children: string}) => (
  <View style={s.head} accessible accessibilityRole="header" accessibilityLabel={children}>
    <Icon name={icon} size={18} color={colors.textDim} />
    <Text style={[type.name, s.headWords]}>{children}</Text>
    {count ? <Text style={[type.name, s.count]}>{count}</Text> : null}
  </View>
);

/** `all`: at every file at once, for when nothing fits by itself. */
export const openVersions = (page: TitlePage, ep: Ep | null, all = false) => openPanel(<Versions page={page} ep={ep} all={all} />);

function Versions({page, ep, all}: {page: TitlePage; ep: Ep | null; all: boolean}) {
  const {t} = page;
  const here = copiesOf(t, ep);
  const [used, setUsed] = useState(fileOf(t, ep)?.id);
  const [files, setFiles] = useState(all);
  const sources = page.canGet && !page.kids;
  const found = useFound(t, ep, sources);
  const p = progressOf(t, page.state, ep);
  const resumes = !!p && !p.finished && p.position > 10;
  const pick = (c: Copy) => {
    if (c.id === used) return;
    phoneNative.haptic('tick');
    setUsed(c.id);
    page.choose(ep, c);
  };
  const name = ep ? `${t.name}, ${epCode(ep)}` : t.name;
  if (files)
    return (
      <Sheet title="All files" sub={name} scroll={false} pad={0} onClose={closeOverlay}>
        <Files page={page} ep={ep} found={found} onBack={all ? undefined : () => setFiles(false)} />
      </Sheet>
    );
  return (
    <Sheet title="Versions" sub={name} onClose={closeOverlay} footer={here.length > 1 && used ? <PlayThis word={resumes ? 'Resume' : 'Play'} onPlay={() => page.playFile(used, ep)} /> : null}>
      {here.length ? (
        <>
          <Head icon="play">{HERE}</Head>
          <View accessibilityRole="radiogroup">
            {here.map((c, i) => (
              <Version key={c.id} copy={c} radio on={c.id === used} label={c.id === used ? 'Play uses this one' : 'Use this one'} file={c.fileName} last={i === here.length - 1} uiId="detail.source.pick" onPress={() => pick(c)} />
            ))}
          </View>
        </>
      ) : null}
      {sources ? <Others page={page} ep={ep} here={here} found={found} onAll={() => setFiles(true)} /> : null}
    </Sheet>
  );
}

function PlayThis({word, onPlay}: {word: string; onPlay: () => void}) {
  const close = useCloseSheet();
  return <Btn primary icon="play" label={word} uiId="detail.source.play" onPress={() => close(onPlay)} />;
}

type VersionProps = {copy: React.ComponentProps<typeof CopyWords>['copy']; label: string; best?: boolean; file?: string | null; radio?: boolean; on?: boolean; last?: boolean; uiId: string; onPress: () => void};
function Version({copy, label, best, file, radio, on, last, uiId, onPress}: VersionProps) {
  return (
    <Tap flat uiId={uiId} hitSlop={0} onPress={onPress} accessibilityRole={radio ? 'radio' : 'button'} accessibilityState={radio ? {checked: !!on} : undefined} accessibilityLabel={copySays(copy, label)} style={[s.copy, last && s.last]}>
      <CopyWords copy={copy} name={label} best={best} file={file}>
        <View style={s.end}>{radio ? on ? <Icon name="check" size={23} color={colors.good} /> : null : <Icon name="download" size={21} color={colors.textDim} />}</View>
      </CopyWords>
    </Tap>
  );
}

/** One from before it came out is asked about first, whatever is to be done with it. */
const sure = (s: Stream, go: () => void) =>
  isEarly(s)
    ? openActions({
        title: 'This one is an early copy',
        body: EARLY_WORDS,
        items: [
          {label: 'Go on anyway', onPress: go},
          {label: 'Not now', onPress: () => {}},
        ],
      })
    : go();

function Others({page, ep, here, found, onAll}: {page: TitlePage; ep: Ep | null; here: Copy[]; found: Found | null; onAll: () => void}) {
  const close = useCloseSheet();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const choices = useMemo(() => (found ? plainChoices(found.streams, here) : []), [found]);
  return (
    <>
      <Head icon="download">{here.length ? 'Get another' : 'Get one'}</Head>
      {found ? null : [0, 1, 2].map(i => (
        <View key={i} style={s.line}>
          <View style={s.bones}>
            <Bone w={86} h={16} r={6} />
            <Bone w={190} h={12} r={6} />
          </View>
        </View>
      ))}
      {found && jobOf(page.t, page.jobs, ep) ? <Text style={[type.body, s.say]}>One is on its way already.</Text> : null}
      {choices.map(({s: x, label}, i) => (
        <Version key={label} copy={x} label={label} best={!!x.recommended} last={i === choices.length - 1 && !found?.streams.length} uiId="detail.source.download" onPress={() => close(() => page.fetch(ep, x))} />
      ))}
      {found && !choices.length ? <Text style={[type.body, s.say]}>{found.failed ? "The search didn't answer. Try again in a moment." : found.release?.line || 'Nothing else fits right now.'}</Text> : null}
      {found?.streams.length ? (
        <Tap flat uiId="detail.sources" hitSlop={0} onPress={onAll} accessibilityRole="button" accessibilityLabel={`All files, ${found.streams.length}`} style={[s.line, s.last]}>
          <Text style={[type.name, s.words]}>All files, with every detail</Text>
          <Text style={type.body}>{found.streams.length}</Text>
          <Icon name="chevronRight" size={20} color={colors.textFaint} />
        </Tap>
      ) : null}
    </>
  );
}

/** Every file there is: a press keeps it, the play mark at its end plays it without keeping. */
function Files({page, ep, found, onBack}: {page: TitlePage; ep: Ep | null; found: Found | null; onBack?: () => void}) {
  const close = useCloseSheet();
  const end = useSheetEnd();
  const [only, setOnly] = useState('');
  const streams = useMemo(() => found?.streams || [], [found]);
  const words = useMemo(() => sharpWords(streams).map(({q, label}) => ({key: q, label})), [streams]);
  const rows = useMemo(() => fileRows(streams, only), [streams, only]);
  const get = useCallback((x: Stream) => close(() => sure(x, () => page.fetch(ep, x))), [close, page, ep]);
  const play = useCallback((x: Stream) => close(() => sure(x, () => page.stream(ep, x, streams))), [close, page, ep, streams]);
  return (
    <>
      <View style={s.bar}>
        {onBack ? <IconBtn icon="chevronLeft" says="Back to the choices" onPress={onBack} style={s.back} /> : null}
        {words.length ? <Words words={words} value={only} onChange={setOnly} uiId="detail.sources.fold" style={onBack ? s.wordsAfter : null} /> : null}
      </View>
      {found ? null : <Bone h={16} r={6} style={s.waits} />}
      {found && !streams.length ? <Text style={[type.body, s.none]}>{found.failed ? "The search didn't answer. Try again in a moment." : found.release?.line || 'There is nothing to choose from right now.'}</Text> : null}
      <FlatList
        key={only}
        data={rows}
        keyExtractor={keyOf}
        renderItem={({item, index}) => ('head' in item ? <Head icon="film" count={item.count}>{item.head}</Head> : <File x={item.file} last={index === rows.length - 1 || 'head' in rows[index + 1]} onGet={get} onPlay={play} />)}
        style={s.files}
        contentContainerStyle={[s.filesIn, {paddingBottom: end}]}
        nestedScrollEnabled
        initialNumToRender={8}
        windowSize={7}
        showsVerticalScrollIndicator={false}
      />
    </>
  );
}

const File = React.memo(function File({x, last, onGet, onPlay}: {x: Stream; last: boolean; onGet: (x: Stream) => void; onPlay: (x: Stream) => void}) {
  const name = x.release || x.filename || 'A file without a name';
  const warn = warnWords(x);
  return (
    <View style={[s.file, last && s.last]}>
      <Tap flat uiId="detail.source.download" hitSlop={0} onPress={() => onGet(x)} accessibilityRole="button" accessibilityLabel={copySays(x, warn, name)} style={s.fileGo}>
        <CopyWords copy={{...x, seeders: x.seeders || 0}} name={x.recommended ? 'The best choice' : null} best={!!x.recommended} file={name} warn={warn} bad={isEarly(x) || !!x.badHere}>
          <View style={s.end}>
            <Icon name="download" size={21} color={colors.textDim} />
          </View>
        </CopyWords>
      </Tap>
      <IconBtn icon="play" small says="Play it now, without keeping it" uiId="detail.source.play" onPress={() => onPlay(x)} />
    </View>
  );
});

const keyOf = (r: FileRow, i: number) => ('head' in r ? r.head : `${r.file.infoHash}${r.file.fileIdx}${i}`);

const s = StyleSheet.create({
  line: {minHeight: 64, paddingVertical: 11, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: 1, borderBottomColor: colors.line},
  last: {borderBottomWidth: 0},
  words: {flex: 1, minWidth: 0},
  copy: {flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.line},
  end: {width: 24, alignSelf: 'center', alignItems: 'center'},
  head: {flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 18, marginBottom: 2},
  headWords: {color: colors.textDim},
  count: {color: colors.textFaint},
  say: {paddingVertical: 10},
  bones: {gap: 10},
  bar: {flexDirection: 'row', alignItems: 'center', minHeight: size.tap, marginBottom: 4},
  back: {marginLeft: 8, marginRight: -8},
  wordsAfter: {marginLeft: -4},
  waits: {marginHorizontal: 20, marginVertical: 24},
  none: {paddingHorizontal: 20, paddingVertical: 14},
  files: {flexGrow: 0, flexShrink: 1},
  filesIn: {paddingHorizontal: 20},
  file: {flexDirection: 'row', alignItems: 'center', gap: 4, borderBottomWidth: 1, borderBottomColor: colors.line},
  fileGo: {flex: 1, minWidth: 0, minHeight: 64, flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 14},
});
