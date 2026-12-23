// The one door to every copy of a film or an episode. What is here comes first, ticked where Play goes;
// pressing another plays it, and it stays the choice on every device. Under it a few plain ones to get,
// and every file for who wants to look.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, FlatList, StyleSheet} from 'react-native';
import Line from '../components/Line';
import Sheet, {LIST_FADE, Group, Say, sheetStyles, Wrong} from '../components/Sheet';
import Words from '../components/Words';
import type {Copy, Stream} from '../api';
import {closeOverlay, openPanel} from '../overlay';
import {isEarly} from '../releaseWords';
import {whenSettled} from '../settle';
import theme from '../theme';
import {copiesOf, copyWords, Ep, epCode, fileOf, tierOf} from './data';
import {choiceWords, fileWords, jobOf, plainChoices, sizeWords, warnWords} from './get';
import {EARLY_WORDS, TitlePage} from './usePage';
import {Found, look} from './useTitle';

const SHARPNESS = ['2160p', '1080p', '720p', 'SD'];

/** `all`: at every file at once, for when nothing fits by itself. */
export const openVersions = (page: TitlePage, ep: Ep | null, all = false) => openPanel(<Versions page={page} ep={ep} all={all} />);

/** For the line that opens it: while focus rests there what is out there is asked for already (a search takes
 *  seconds, and api.ts keeps the answer). */
export function useAskAhead(page: TitlePage, ep: Ep | null) {
  const off = useRef<(() => void) | null>(null);
  useEffect(() => () => off.current?.(), []);
  return (on: boolean) => {
    off.current?.();
    off.current = on && page.canGet && !page.kids ? whenSettled(() => void look(page.t, ep)) : null;
  };
}

function Versions({page, ep, all}: {page: TitlePage; ep: Ep | null; all: boolean}) {
  const {t} = page;
  const here = copiesOf(t, ep);
  const used = fileOf(t, ep)?.id;
  const sources = page.canGet && !page.kids;
  const [found, setFound] = useState<Found | null>(null);
  const [files, setFiles] = useState(all);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!sources) return;
    let on = true;
    look(t, ep).then(r => on && setFound(r));
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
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
      <Sheet title="Versions" sub={name} onClose={closeOverlay}>
        {here.map(c => (
          <Line
            key={c.id}
            uiId="detail.source.play"
            label={tierOf(c)}
            sub={copyWords(c)}
            value={sizeWords(c.sizeBytes)}
            on={c.id === used}
            focus={c.id === used}
            onPress={() => pick(c)}
          />
        ))}
        {sources ? <Group>{here.length ? 'Get another' : 'Get one'}</Group> : null}
        {sources && !found ? (
          <>
            <ActivityIndicator color={theme.colors.text} style={styles.wait} />
            {here.length ? null : <Line label="Looking" focus off />}
          </>
        ) : null}
        {found && jobOf(t, page.jobs, ep) ? <Say faint>One is on its way already.</Say> : null}
        {choices.map(({s, label}, i) => (
          <Line
            key={label}
            uiId="detail.source.download"
            label={label}
            sub={choiceWords(s)}
            value={sizeWords(s.sizeBytes)}
            focus={!here.length && !i && !files}
            onPress={() => get(s)}
          />
        ))}
        {found && !choices.length ? <Say faint>{found.failed ? "The search didn't answer. Try again in a moment." : found.release?.line || 'Nothing else fits right now.'}</Say> : null}
        {found?.streams.length ? (
          <Line uiId="detail.sources" label="All files" value={String(found.streams.length)} focus={!here.length && !choices.length && !files} onPress={() => setFiles(true)} />
        ) : found && !here.length ? (
          <Line label="All right" focus onPress={closeOverlay} />
        ) : null}
      </Sheet>
      {files && found?.streams.length ? <AllFiles page={page} ep={ep} name={name} streams={found.streams} onGet={get} onClose={all ? closeOverlay : () => setFiles(false)} /> : null}
    </>
  );
}

const FileLine = React.memo(function FileLine({s, focus, onPress}: {s: Stream; focus: boolean; onPress: (s: Stream) => void}) {
  return (
    <Line
      uiId="detail.source.pick"
      label={s.release || s.filename || 'A file without a name'}
      sub={[warnWords(s), fileWords(s)].filter(Boolean).join(', ')}
      value={sizeWords(s.sizeBytes)}
      focus={focus}
      onPress={() => onPress(s)}
    />
  );
});

function AllFiles({page, ep, name, streams, onGet, onClose}: {page: TitlePage; ep: Ep | null; name: string; streams: Stream[]; onGet: (s: Stream) => void; onClose: () => void}) {
  const [only, setOnly] = useState<string | null>(null);
  const [file, setFile] = useState<Stream | null>(null);
  const words = useMemo(() => {
    const some = SHARPNESS.filter(q => streams.some(s => s.quality === q));
    return some.length > 1 ? [{id: '', label: 'All'}, ...some.map(q => ({id: q, label: q === '2160p' ? '4K' : q}))] : [];
  }, [streams]);
  const shown = useMemo(() => (only ? streams.filter(s => s.quality === only) : streams), [streams, only]);
  const back = useCallback(() => setFile(null), []);
  return (
    <>
      <Sheet title="All files" sub={name} width={460} own onClose={onClose}>
        {words.length ? <Words uiId="detail.sources.fold" words={words} on={only || ''} onPick={setOnly} edgeLeft={false} inset={13} /> : null}
        <FlatList
          key={only || ''}
          data={shown}
          keyExtractor={(s, i) => `${s.infoHash}${s.fileIdx}${i}`}
          style={styles.files}
          contentContainerStyle={sheetStyles.body}
          showsVerticalScrollIndicator={false}
          fadingEdgeLength={LIST_FADE}
          initialNumToRender={8}
          windowSize={7}
          renderItem={({item, index}) => <FileLine s={item} focus={only == null && !index} onPress={setFile} />}
        />
      </Sheet>
      {file ? (
        <Sheet title={file.release || file.filename || 'A file without a name'} onClose={back}>
          <Say faint>{[fileWords(file), sizeWords(file.sizeBytes)].filter(Boolean).join(', ')}</Say>
          {warnWords(file) ? <Wrong>{warnWords(file)}</Wrong> : null}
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

const styles = StyleSheet.create({
  wait: {alignSelf: 'flex-start', marginVertical: 14},
  files: {height: 320},
});
