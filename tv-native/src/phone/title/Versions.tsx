// The one door to every copy of a film or an episode. What is here comes first, ticked where Play goes: a
// press moves the tick, and it stays there on every device. Under it a few plain ones to get, and every
// file for who wants to look.
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {FlatList, StyleSheet, Text, View} from 'react-native';
import type {Copy, Stream} from '../../api';
import {closeOverlay, openActions, openPanel} from '../../overlay';
import {isEarly} from '../../releaseWords';
import {copiesOf, copyWords, Ep, epCode, fileOf, progressOf, tierOf} from '../../title/data';
import {choiceWords, fileWords, jobOf, plainChoices, sizeWords, warnWords} from '../../title/get';
import {EARLY_WORDS, TitlePage} from '../../title/usePage';
import {Found, look} from '../../title/useTitle';
import {phoneNative} from '../native';
import Bone from '../ui/Bone';
import Btn, {IconBtn} from '../ui/Btn';
import Icon from '../ui/Icon';
import Sheet, {useCloseSheet, useSheetEnd} from '../ui/Sheet';
import Tap from '../ui/Tap';
import Words from '../ui/Words';
import {colors, size, type} from '../theme';

const SHARPNESS = ['2160p', '1080p', '720p', 'SD'];
const listed = (words: (string | null | undefined | false)[]) => words.filter(Boolean).join(', ');

/** `all`: at every file at once, for when nothing fits by itself. */
export const openVersions = (page: TitlePage, ep: Ep | null, all = false) => openPanel(<Versions page={page} ep={ep} all={all} />);

function Versions({page, ep, all}: {page: TitlePage; ep: Ep | null; all: boolean}) {
  const {t} = page;
  const here = copiesOf(t, ep);
  const [used, setUsed] = useState(fileOf(t, ep)?.id);
  const [found, setFound] = useState<Found | null>(null);
  const [files, setFiles] = useState(all);
  const sources = page.canGet && !page.kids;
  const p = progressOf(t, page.state, ep);
  const resumes = !!p && !p.finished && p.position > 10;
  useEffect(() => {
    if (!sources) return;
    let on = true;
    look(t, ep).then(r => on && setFound(r));
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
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
        <View accessibilityRole="radiogroup">
          {here.map((c, i) => (
            <Version key={c.id} radio on={c.id === used} label={tierOf(c)} sub={listed([copyWords(c), sizeWords(c.sizeBytes)])} last={i === here.length - 1} uiId="detail.source.pick" onPress={() => pick(c)} />
          ))}
        </View>
      ) : null}
      {sources ? <Others page={page} ep={ep} here={here} found={found} onAll={() => setFiles(true)} /> : null}
    </Sheet>
  );
}

function PlayThis({word, onPlay}: {word: string; onPlay: () => void}) {
  const close = useCloseSheet();
  return <Btn primary icon="play" label={word} uiId="detail.source.play" onPress={() => close(onPlay)} />;
}

function Version({label, sub, radio, on, last, uiId, onPress}: {label: string; sub: string; radio?: boolean; on?: boolean; last?: boolean; uiId: string; onPress: () => void}) {
  return (
    <Tap flat uiId={uiId} hitSlop={0} onPress={onPress} accessibilityRole={radio ? 'radio' : 'button'} accessibilityState={radio ? {checked: !!on} : undefined} accessibilityLabel={listed([label, sub])} style={[s.line, last && s.last]}>
      <View style={s.words}>
        <Text style={[type.name, radio && !on && s.other]}>{label}</Text>
        {sub ? <Text style={type.small}>{sub}</Text> : null}
      </View>
      <View style={s.end}>{radio ? on ? <Icon name="check" size={23} color={colors.good} /> : null : <Icon name="plus" size={23} color={colors.textFaint} />}</View>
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
      <Text style={[type.name, s.head]} accessibilityRole="header">
        {here.length ? 'Get another' : 'Get one'}
      </Text>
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
        <Version key={label} label={label} sub={listed([choiceWords(x), sizeWords(x.sizeBytes)])} last={i === choices.length - 1 && !found?.streams.length} uiId="detail.source.download" onPress={() => close(() => page.fetch(ep, x))} />
      ))}
      {found && !choices.length ? <Text style={[type.body, s.say]}>{found.failed ? "The search didn't answer. Try again in a moment." : found.release?.line || 'Nothing else fits right now.'}</Text> : null}
      {found?.streams.length ? (
        <Tap flat uiId="detail.sources" hitSlop={0} onPress={onAll} accessibilityRole="button" accessibilityLabel={`All files, ${found.streams.length}`} style={[s.line, s.last]}>
          <Text style={[type.name, s.words]}>All files</Text>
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
  const words = useMemo(() => {
    const some = SHARPNESS.filter(q => streams.some(x => x.quality === q));
    return some.length > 1 ? [{key: '', label: 'All'}, ...some.map(q => ({key: q, label: q === '2160p' ? '4K' : q}))] : [];
  }, [streams]);
  const shown = useMemo(() => (only ? streams.filter(x => x.quality === only) : streams), [streams, only]);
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
        data={shown}
        keyExtractor={(x, i) => `${x.infoHash}${x.fileIdx}${i}`}
        renderItem={({item, index}) => <File x={item} last={index === shown.length - 1} onGet={get} onPlay={play} />}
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
      <Tap flat uiId="detail.source.download" hitSlop={0} onPress={() => onGet(x)} accessibilityRole="button" accessibilityLabel={listed([name, fileWords(x), sizeWords(x.sizeBytes), warn])} style={s.fileGo}>
        <Text style={[type.buttonSmall, s.fileName]}>{name}</Text>
        <Text style={type.small}>{listed([fileWords(x), sizeWords(x.sizeBytes)])}</Text>
        {warn ? <Text style={[type.small, (isEarly(x) || !!x.badHere) && s.warn]}>{warn}</Text> : null}
      </Tap>
      <IconBtn icon="play" small says="Play it now, without keeping it" uiId="detail.source.play" onPress={() => onPlay(x)} />
    </View>
  );
});

const s = StyleSheet.create({
  line: {minHeight: 64, paddingVertical: 11, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: 1, borderBottomColor: colors.line},
  last: {borderBottomWidth: 0},
  words: {flex: 1, minWidth: 0},
  other: {color: colors.textDim},
  end: {width: 24, alignItems: 'center'},
  head: {marginTop: 20, marginBottom: 2, color: colors.textDim},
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
  fileGo: {flex: 1, minWidth: 0, minHeight: 64, justifyContent: 'center', paddingVertical: 11},
  fileName: {marginBottom: 2},
  warn: {color: colors.star},
});
