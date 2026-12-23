// Subtitles and sound. One line for each language, the best version of it, a tick on the one that is on;
// what is chosen is on the picture beside the panel at once, so the panel stays.
import React, {useState} from 'react';
import {Text, StyleSheet} from 'react-native';
import Line from '../../components/Line';
import Sheet, {Group, Say} from '../../components/Sheet';
import {langCode} from '../../lang';
import {nextChoice, readStyle, styleLabel} from '../../subStyle';
import theme from '../../theme';
import {delayWords, LangLine, langLines} from '../langLines';
import {trackOn} from '../parts/subtitles';
import {resyncMode, undoable} from '../resync';
import type {Session, Track} from '../session';
import {audioFull, audioName, audioSub} from '../subTracks';

const {colors, fontSize} = theme;
const STEP_S = 0.5;

/** The sound, one of three: as it is, speech in front, or loud scenes turned down. */
const SOUNDS = [
  {uiId: 'player.audio.normal', words: 'Normal', sub: null, nightMode: false, dialogueBoost: false},
  {uiId: 'player.audio.dialogue', words: 'Clear voices', sub: 'Speech stands out', nightMode: false, dialogueBoost: true},
  {uiId: 'player.audio.night', words: 'Quiet night', sub: 'Loud scenes are turned down', nightMode: true, dialogueBoost: false},
];

const Timing = ({p, on}: {p: Session; on: Track}) => {
  const {timing, delays} = p.s;
  const late = delays[on.url] || 0;
  const mode = resyncMode({isTorrent: p.isTorrent, url: on.url});
  // (once there it stays: gone from under the focus, the next OK was "Earlier"'s)
  const back = undoable(mode, on.timing) && !timing;
  const [had, setHad] = useState(back);
  if (back && !had) setHad(true);
  return (
    <>
      <Text style={styles.late}>{delayWords(late)}</Text>
      <Line focus uiId="player.subtitles.nudge" label="Earlier" sub="They come too late" onPress={() => p.setDelay(on.url, late - STEP_S)} />
      <Line uiId="player.subtitles.nudge" label="Later" sub="They come too early" onPress={() => p.setDelay(on.url, late + STEP_S)} />
      <Line uiId="player.subtitles.resync" label={timing ? timing.text : mode === 'audio' ? 'Match them to the sound' : 'Load them again'} off={!!timing && !timing.done} onPress={() => p.matchSubs()} />
      {had ? <Line uiId="player.subtitles.undo" label="Back to how they came" off={!back} onPress={() => back && p.unmatchSubs()} /> : null}
    </>
  );
};

export default function SoundSheet({p, fxWhy}: {p: Session; fxWhy: string | null}) {
  const {tracks, subKey, prefs, item, audioIdx} = p.s;
  // (one Sheet for both pages: the focus goes back to where it was before the panel only when it closes)
  const [page, setPage] = useState<null | 'timing' | 'all'>(null);
  const [far, setFar] = useState(false);
  const on = trackOn(p);
  // (in the order they had when the panel came up: a choice moves the tick, not the lines)
  const [first] = useState(subKey || p.subWas);
  const lines = langLines(tracks, {wanted: langCode(prefs.subLang), on: first});
  const has = (l: LangLine<Track>) => l.tracks.some(t => t.key === subKey);
  const chosen = [...lines.near, ...lines.far].find(has);

  if (page === 'timing' && on) {
    return (
      <Sheet overFilm title="Not in time?" sub={chosen?.name} onClose={() => setPage('all')}>
        <Timing p={p} on={on} />
      </Sheet>
    );
  }
  const language = (l: LangLine<Track>, i = -1) => {
    const nth = l.tracks.findIndex(t => t.key === subKey);
    return (
      <React.Fragment key={l.name}>
        <Line
          uiId="player.subtitles.pick"
          label={l.name}
          sub={(has(l) ? on : l.tracks[0])?.ai ? 'Translated by AI' : null}
          on={has(l)}
          focus={i === 0 || (i < 0 && !page && has(l))}
          onPress={() => !has(l) && p.pickSub(l.tracks[0])}
        />
        {has(l) && l.tracks.length > 1 ? <Line quiet uiId="player.subtitles.another" label="Another version" value={`${nth + 1} of ${l.tracks.length}`} onPress={() => p.pickSub(l.tracks[(nth + 1) % l.tracks.length])} /> : null}
      </React.Fragment>
    );
  };
  const style = readStyle(prefs);
  const dubs = item?.audioTracks || [];
  const sound = SOUNDS.find(x => x.nightMode === !!prefs.nightMode && x.dialogueBoost === !!prefs.dialogueBoost) || SOUNDS[2];
  return (
    <Sheet overFilm title="Subtitles and sound" onClose={p.close}>
      <Group>Subtitles</Group>
      <Line uiId="player.subtitles.pick" label="Off" on={!subKey} focus={!page && !subKey} onPress={() => p.pickSub(null)} />
      {tracks.length ? null : <Say faint>This one has no subtitles yet</Say>}
      {lines.near.map(l => language(l))}
      {far ? lines.far.map(language) : lines.far.length ? <Line uiId="player.subtitles.others" label="Other languages" value={String(lines.far.length)} onPress={() => setFar(true)} /> : null}
      {on ? (
        <>
          <Line uiId="player.subtitles.timing" focus={page === 'all'} label="Not in time?" value={p.s.delays[on.url] ? delayWords(p.s.delays[on.url]) : null} onPress={() => setPage('timing')} />
          <Line uiId="player.subtitles.style" label="Size" value={styleLabel('subSize', style)} onPress={() => p.setPref('subSize', nextChoice('subSize', style.subSize))} />
        </>
      ) : null}
      {dubs.length > 1 || !fxWhy ? <Group>Sound</Group> : null}
      {dubs.length > 1
        ? dubs.map(t => (
            <Line
              key={t.index}
              uiId="player.audio.pick"
              label={audioName(t)}
              sub={audioSub(t, dubs)}
              on={audioIdx === t.index}
              onPress={() => audioIdx !== t.index && p.switchAudio(t.index, audioFull(t, dubs))}
            />
          ))
        : null}
      {dubs.length > 1 && !fxWhy ? <Group>How it sounds</Group> : null}
      {fxWhy
        ? null
        : SOUNDS.map(x => (
            <Line
              key={x.uiId}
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
    </Sheet>
  );
}

const styles = StyleSheet.create({
  late: {color: colors.text, fontSize: fontSize.row, lineHeight: 26, fontWeight: '700', fontVariant: ['tabular-nums'], marginBottom: 6},
});
