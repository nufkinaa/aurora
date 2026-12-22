// "Something wrong with this one?": say what is wrong, and Aurora gets the best other copy by itself. This
// one plays until the new one is in; the bad one is not picked again (the server's src/media/replace.js).
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, StyleSheet, View} from 'react-native';
import Line from './Line';
import Sheet, {Say} from './Sheet';
import {api, ReplaceView} from '../api';
import {clientContext} from '../clientContext';
import {afterFocusLeaves} from '../focus';
import {closeOverlay, openReport} from '../overlay';
import {bestOther, copyReport, replaceStatusText, WRONG} from '../replaceLogic';
import {currentRouteName, rootNav} from '../rootNav';
import {showToast} from '../toast';
import {track} from '../usage';
import theme from '../theme';

const POLL_MS = 4000;
type Say_ = {title: string; words: string; reason?: string};

export default function WrongSheet({libraryId, title, context, onClose}: {libraryId: string; title: string; context?: Record<string, unknown>; onClose?: () => void}) {
  const {profileId, profileName} = rootNav();
  const who = profileId || '';
  const [view, setView] = useState<ReplaceView | null>(null);
  // the reason whose copies are being looked at
  const [looking, setLooking] = useState(false);
  const [said, setSaid] = useState<Say_ | null>(null);
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );
  const close = useCallback(() => {
    closeOverlay();
    onClose?.();
  }, [onClose]);
  const read = useCallback(() => {
    api.replaceView(libraryId, who).then(v => live.current && setView(v), () => {});
  }, [libraryId, who]);
  const active = view?.active;
  useEffect(() => {
    track('feat', {f: 'replace_open'});
    read();
  }, [read]);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(read, POLL_MS);
    return () => clearInterval(t);
  }, [active, read]);

  const facts = (note: string | null) => ({...clientContext(), route: `tv:${currentRouteName()}`, ...(context || {}), note});
  const pick = async (reason: string, label: string) => {
    setLooking(true);
    try {
      const {streams = []} = await api.replaceSources(libraryId, who, reason);
      if (!live.current) return;
      const best = bestOther(streams, reason);
      if (!best) return setSaid({title: 'No better one right now', words: 'Every other copy out there has the same trouble, or worse.', reason: label});
      const note = reason === 'other' ? label : null;
      await api.replaceRequest(libraryId, {profile: who, reason, note: note || undefined, source: {infoHash: best.infoHash, fileIdx: best.fileIdx || 0}, context: facts(note)});
      track('feat', {f: 'replace'});
      close();
      showToast('Getting another one. This one plays until then.');
    } catch (e) {
      if (live.current) setSaid({title: 'No better one right now', words: (e as Error)?.message || 'The search did not answer. Try again in a moment.', reason: label});
    }
  };
  const tell = async () => {
    close();
    try {
      await api.report(copyReport({reasonLabel: said!.reason, note: ''}), facts(null), profileName || null);
      showToast('Sent. Thank you.');
    } catch {
      showToast('That did not work. Try again.');
    }
  };
  const stop = async () => {
    close();
    try {
      await api.replaceCancel(libraryId, who);
      showToast('Stopped. Yours stays.');
    } catch (e) {
      showToast((e as Error)?.message || 'That did not work. Try again.');
    }
  };

  if (active)
    return (
      <Sheet title="Another one is on its way" sub={title} onClose={close}>
        <Say>{active.waiting ? 'Ready. It takes over when nobody is watching this one.' : `${replaceStatusText(active)}. This one plays until then.`}</Say>
        <View style={styles.bar}>
          <View style={[styles.fill, {width: `${Math.round(Math.min(1, active.progress || 0) * 100)}%`}]} />
        </View>
        <Line key="ok" icon="check" label="All right" focus onPress={close} />
        {active.mine ? <Line key="stop" icon="close" label="Stop it" danger uiId="replace.cancel" onPress={stop} /> : null}
      </Sheet>
    );
  if (said || (view && !view.can))
    return (
      <Sheet title={said ? said.title : 'Something wrong with this one?'} sub={title} onClose={close}>
        <Say>{said ? said.words : view!.why || "This one can't be replaced from here."}</Say>
        {said ? <Line key="tell" icon="send" label="Tell whoever runs Aurora" focus uiId="replace.other.send" onPress={tell} /> : null}
        <Line key="close" icon="check" label="All right" focus={!said} onPress={close} />
      </Sheet>
    );
  return (
    <Sheet title="Something wrong with this one?" sub={title} onClose={close}>
      {looking ? (
        <>
          <ActivityIndicator color={theme.colors.text} style={styles.wait} />
          <Line label="Looking for a better one" focus off />
        </>
      ) : (
        <>
          {WRONG.map((w, i) => (
            <Line key={w.id} label={w.label} focus={i === 0} uiId="replace.reason" onPress={() => pick(w.id, w.label)} />
          ))}
          <Line
            label="Something else"
            onPress={() => {
              close();
              afterFocusLeaves(() => openReport(title));
            }}
          />
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  wait: {alignSelf: 'flex-start', marginVertical: 14},
  bar: {height: 5, borderRadius: 3, backgroundColor: 'rgba(226,222,255,0.16)', overflow: 'hidden', marginVertical: 14},
  fill: {height: 5, borderRadius: 3, backgroundColor: theme.track.colors[0]},
});
