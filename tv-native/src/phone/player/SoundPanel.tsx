// Subtitles and sound. One line for each language, the best version of it, a tick on the one that is on.
import React, {useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {langCode} from '../../lang';
import {delayWords, LangLine, langLines} from '../../playback/langLines';
import {trackOn} from '../../playback/parts/subtitles';
import {resyncMode, undoable} from '../../playback/resync';
import type {Session, Track} from '../../playback/session';
import {audioFull, audioName, audioSub} from '../../playback/subTracks';
import {readStyle, SUB_STYLE_CHOICES, SUB_STYLE_LABELS, SubStyle} from '../../subStyle';
import {colors, type} from '../theme';
import Words from '../ui/Words';
import {Heads, IN, Pick, Rule, Small} from './Panel';
import {isSaved} from './saved';

const STEP_S = 0.5;

/** The sound, one of three: as it is, speech in front, or loud scenes turned down. */
const SOUNDS = [
  {uiId: 'player.audio.normal', words: 'Normal', sub: null, nightMode: false, dialogueBoost: false},
  {uiId: 'player.audio.dialogue', words: 'Clear voices', sub: 'Speech stands out', nightMode: false, dialogueBoost: true},
  {uiId: 'player.audio.night', words: 'Quiet night', sub: 'Loud scenes are turned down', nightMode: true, dialogueBoost: false},
];

const Timing = ({p, on, line}: {p: Session; on: Track; line?: LangLine<Track>}) => {
  const {timing, delays} = p.s;
  const late = delays[on.url] || 0;
  const mode = resyncMode({isTorrent: p.isTorrent, url: on.url});
  const same = line?.tracks || [];
  const nth = same.findIndex(t => t.key === on.key);
  return (
    <View style={s.timing}>
      <View style={s.nudge}>
        <Small uiId="player.subtitles.nudge" label="Earlier" says="Earlier, they come too late" onPress={() => p.setDelay(on.url, late - STEP_S)} />
        <Text style={[type.body, s.late]} accessibilityLiveRegion="polite">
          {delayWords(late)}
        </Text>
        <Small uiId="player.subtitles.nudge" label="Later" says="Later, they come too early" onPress={() => p.setDelay(on.url, late + STEP_S)} />
      </View>
      {isSaved(p) ? null : <Pick uiId="player.subtitles.resync" label={timing ? timing.text : mode === 'audio' ? 'Match them to the sound' : 'Load them again'} disabled={!!timing && !timing.done} onPress={() => p.matchSubs()} />}
      {undoable(mode, on.timing) && !timing ? <Pick uiId="player.subtitles.undo" label="Back to how they came" onPress={() => p.unmatchSubs()} /> : null}
      {same.length > 1 ? <Pick uiId="player.subtitles.another" label="Try another one" sub={`${nth + 1} of ${same.length} in ${line!.name}`} onPress={() => p.pickSub(same[(nth + 1) % same.length])} /> : null}
    </View>
  );
};

const PLACES = SUB_STYLE_CHOICES.subPos.map(key => ({key, label: SUB_STYLE_LABELS.subPos[key]}));

function Subtitles({p}: {p: Session}) {
  const {tracks, subKey, prefs} = p.s;
  const [timing, setTiming] = useState(false);
  const [far, setFar] = useState(false);
  const on = trackOn(p);
  // (in the order they had when the panel came up: a choice moves the tick, not the lines)
  const [first] = useState(subKey);
  const lines = langLines(tracks, {wanted: langCode(prefs.subLang), on: first});
  const has = (l: LangLine<Track>) => l.tracks.some(t => t.key === subKey);
  const language = (l: LangLine<Track>) => (
    <React.Fragment key={l.name}>
      <Pick choice uiId="player.subtitles.pick" label={l.name} sub={(has(l) ? on : l.tracks[0])?.ai ? 'Translated by AI' : null} on={has(l)} onPress={() => !has(l) && p.pickSub(l.tracks[0])} />
      {has(l) && on ? timing ? <Timing p={p} on={on} line={l} /> : <Pick dim uiId="player.subtitles.timing" label="Not in time?" onPress={() => setTiming(true)} /> : null}
    </React.Fragment>
  );
  const style = readStyle(prefs);
  const sizes = SUB_STYLE_CHOICES.subSize;
  const at = sizes.indexOf(style.subSize);
  const sized = (d: 1 | -1) => p.setPref('subSize', sizes[Math.max(0, Math.min(sizes.length - 1, at + d))]);
  return (
    <>
      <Pick choice uiId="player.subtitles.pick" label="Off" on={!subKey} onPress={() => p.pickSub(null)} />
      {tracks.length ? null : <Text style={[type.body, s.none]}>This one has no subtitles yet</Text>}
      {lines.near.map(language)}
      {far ? lines.far.map(language) : lines.far.length ? <Pick uiId="player.subtitles.others" icon="chevronDown" label="Other languages" onPress={() => setFar(true)} /> : null}
      {on ? (
        <>
          <Rule />
          <View style={s.set}>
            <Text style={[type.name, s.setName]}>Size</Text>
            <Small uiId="player.subtitles.style" label="A" says="Smaller subtitles" off={at <= 0} onPress={() => sized(-1)} />
            <Small uiId="player.subtitles.style" big label="A" says="Larger subtitles" off={at >= sizes.length - 1} onPress={() => sized(1)} />
          </View>
          <View style={s.set}>
            <Text style={[type.name, s.setName]}>Place</Text>
            <Words<SubStyle['subPos']> words={PLACES} value={style.subPos} onChange={v => p.setPref('subPos', v)} uiId="player.subtitles.style" style={s.places} />
          </View>
        </>
      ) : null}
    </>
  );
}

function Sound({p, fxWhy}: {p: Session; fxWhy: string | null}) {
  const {prefs, item, audioIdx} = p.s;
  const dubs = item?.audioTracks || [];
  const sound = SOUNDS.find(x => x.nightMode === !!prefs.nightMode && x.dialogueBoost === !!prefs.dialogueBoost) || SOUNDS[2];
  return (
    <>
      {dubs.length > 1 ? (
        <>
          {dubs.map(t => (
            <Pick key={t.index} choice uiId="player.audio.pick" label={audioName(t)} sub={audioSub(t, dubs)} on={audioIdx === t.index} onPress={() => audioIdx !== t.index && p.switchAudio(t.index, audioFull(t, dubs))} />
          ))}
          {fxWhy ? null : <Rule />}
        </>
      ) : null}
      {fxWhy
        ? null
        : SOUNDS.map(x => (
            <Pick
              key={x.uiId}
              choice
              uiId={x.uiId}
              label={x.words}
              sub={x.sub}
              on={x === sound}
              onPress={() => {
                p.setPref('nightMode', x.nightMode);
                p.setPref('dialogueBoost', x.dialogueBoost);
              }}
            />
          ))}
      {dubs.length < 2 && fxWhy ? <Text style={[type.body, s.none]}>{fxWhy}</Text> : null}
    </>
  );
}

const HALVES = [
  {key: 'words' as const, label: 'Subtitles'},
  {key: 'sound' as const, label: 'Sound'},
];
export default function SoundPanel({p, fxWhy, wide}: {p: Session; fxWhy: string | null; wide: boolean}) {
  const [half, setHalf] = useState<'words' | 'sound'>('words');
  // Sideways there is little height: one of the two at a time.
  if (wide)
    return (
      <>
        <Words words={HALVES} value={half} onChange={setHalf} style={s.halves} />
        {half === 'words' ? <Subtitles p={p} /> : <Sound p={p} fxWhy={fxWhy} />}
      </>
    );
  return (
    <>
      <Heads>Subtitles</Heads>
      <Subtitles p={p} />
      <Rule />
      <Heads>Sound</Heads>
      <Sound p={p} fxWhy={fxWhy} />
    </>
  );
}

const s = StyleSheet.create({
  // (under the words of its language)
  timing: {paddingLeft: 34, paddingBottom: 8},
  nudge: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: IN - 10, paddingVertical: 4, marginLeft: 0},
  late: {flexShrink: 1, textAlign: 'center', fontVariant: ['tabular-nums']},
  none: {paddingHorizontal: IN - 10, paddingVertical: 10, paddingLeft: IN - 10 + 34, color: colors.textFaint},
  set: {flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 54, paddingHorizontal: IN - 10},
  setName: {flex: 1},
  places: {marginRight: -18},
  halves: {marginLeft: IN - 10 - 18, marginBottom: 4},
});
