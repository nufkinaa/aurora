// A newer app: offered, brought here, installed; or already here and waiting for a restart.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, StyleSheet, View} from 'react-native';
import Btn from './Btn';
import Sheet, {Say, sheetStyles, Wrong} from './Sheet';
import {closeOverlay} from '../overlay';
import {showToast} from '../toast';
import {
  APP_VERSION,
  canInstall,
  cancelDownload,
  canRelaunch,
  downloadUpdate,
  installUpdate,
  openInstallSettings,
  openRelaunchSettings,
  restartIntoUpdate,
  UpdateInfo,
  updateReady,
} from '../update';
import {track} from '../usage';
import theme from '../theme';

const {track: light} = theme;

const useFront = (fn: () => void) => {
  const now = useRef(fn);
  now.current = fn;
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => s === 'active' && now.current());
    return () => sub.remove();
  }, []);
};

export function UpdateReadySheet({info}: {info: UpdateInfo}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // Whether Android lets Aurora open itself again: asked once more after a visit to its settings.
  const [reopens, setReopens] = useState<boolean | null>(null);
  useEffect(() => {
    canRelaunch().then(setReopens);
  }, []);
  useFront(() => canRelaunch().then(setReopens));
  const pressed = useRef(false); // (OK twice on a TV that is busy: both come before the button can say so)
  const now = async () => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    try {
      await restartIntoUpdate(); // (the system replaces the app from here)
    } catch (e) {
      setBusy(false);
      setErr((e as Error)?.message || 'The update did not start.');
    }
  };
  if (err) return <UpdateSheet info={info} wrong={err} />;
  return (
    <Sheet title="An update is ready" onClose={closeOverlay}>
      <Say>
        {reopens === false
          ? `Aurora ${info.version} is on this TV. It closes for a few seconds; open it again from the home screen.`
          : `Aurora ${info.version} is on this TV. It closes for a few seconds and comes back.`}
      </Say>
      <Say faint>Later puts it in the next time you leave Aurora.</Say>
      <View style={sheetStyles.answers}>
        <Btn wide primary uiId="update.restart" label={busy ? 'Installing' : 'Restart now'} busy={busy} onPress={now} hasTVPreferredFocus />
        {busy ? null : <Btn wide label="Later" onPress={closeOverlay} />}
        {busy || reopens !== false ? null : (
          <Btn
            wide
            label="Let Aurora open itself again"
            onPress={async () => {
              if (!(await openRelaunchSettings())) showToast('Allow "Display over other apps" for Aurora in Settings, Apps, Special app access');
            }}
          />
        )}
      </View>
    </Sheet>
  );
}

const mb = (b: number) => `${(b / 1048576).toFixed(0)} MB`;
type Stage = 'offer' | 'coming' | 'permission' | 'installing' | 'failed';

// (`wrong`: it was here, and did not go in by itself)
export function UpdateSheet({info, wrong = ''}: {info: UpdateInfo; wrong?: string}) {
  const isHere = () => updateReady()?.version === info.version;
  const [ready, setReady] = useState(isHere);
  const [stage, setStage] = useState<Stage>('offer');
  const [got, setGot] = useState({received: 0, total: 0});
  const [err, setErr] = useState(wrong);
  const path = useRef<string | null>(null);
  // Once this sheet is gone (Later, a film sent from the phone, another person) nothing more is fetched or installed.
  const here = useRef(true);
  const coming = useRef(false);
  useEffect(
    () => () => {
      here.current = false;
      if (coming.current) cancelDownload();
    },
    [],
  );
  const failed = (e: unknown, words: string) => {
    setErr((e as Error)?.message || words);
    setStage('failed');
  };

  // The permission comes first, before 40 MB are fetched: back from Android's screen, it carries on by itself.
  const going = useRef(false); // (OK twice: one update)
  const go = useCallback(async () => {
    if (going.current) return;
    going.current = true;
    try {
      if (!(await canInstall())) return setStage('permission');
      setErr('');
      if (!path.current) {
        setStage('coming');
        setGot({received: 0, total: 0});
        track('feat', {f: 'tv_update'});
        coming.current = true;
        path.current = await downloadUpdate(info.url, setGot).finally(() => (coming.current = false));
        if (!here.current) return;
        if (isHere()) return setReady(true);
      }
      setStage('installing');
      await installUpdate(path.current);
    } catch (e) {
      path.current = null; // (what came may be damaged: Try again fetches it again)
      failed(e, "The update didn't arrive.");
    } finally {
      going.current = false;
    }
  }, [info.url]);
  useFront(() => {
    if (stage === 'permission') canInstall().then(ok => (ok ? go() : undefined));
    // (still this Aurora: Android was told no. What came is kept.)
    if (stage === 'installing') setStage('offer');
  });

  const share = got.total > 0 ? Math.min(1, got.received / got.total) : 0;

  if (ready) return <UpdateReadySheet info={info} />;
  return (
    <Sheet title={`Aurora ${info.version} is here`} onClose={closeOverlay}>
      {stage === 'offer' ? (
        <>
          <Say>{info.notes || 'A new version for this TV.'}</Say>
          <Say faint>{`This TV has ${APP_VERSION}. It takes about a minute.`}</Say>
        </>
      ) : null}
      {stage === 'coming' ? (
        <>
          <Say>{got.total > 0 ? `${mb(got.received)} of ${mb(got.total)}` : 'Fetching it'}</Say>
          <View style={styles.bar}>
            <View style={[styles.fill, {width: `${share * 100}%`}]} />
          </View>
        </>
      ) : null}
      {stage === 'permission' ? (
        <>
          <Say>Android asks once if Aurora may install its own updates. Switch it on, then press Back to come here.</Say>
          <Say faint>No screen opened? Settings, Apps, Security, Unknown sources, Aurora.</Say>
        </>
      ) : null}
      {stage === 'installing' ? <Say>Android asks you to confirm. Aurora opens again as the new version.</Say> : null}
      {err ? <Wrong>{err}</Wrong> : null}
      <View style={sheetStyles.answers} key={stage}>
        {stage === 'offer' ? <Btn wide primary uiId="update.install" label="Update now" onPress={go} hasTVPreferredFocus /> : null}
        {stage === 'failed' ? <Btn wide primary uiId="update.retry" label="Try again" onPress={go} hasTVPreferredFocus /> : null}
        {stage === 'permission' ? (
          <Btn wide primary label="Open that screen" onPress={() => openInstallSettings().catch(e => setErr((e as Error).message || 'It did not open.'))} hasTVPreferredFocus />
        ) : null}
        {stage === 'installing' ? (
          <Btn wide label="Close" onPress={closeOverlay} hasTVPreferredFocus />
        ) : (
          <Btn wide uiId="update.later" label={stage === 'coming' ? 'Cancel' : 'Later'} onPress={closeOverlay} hasTVPreferredFocus={stage === 'coming'} />
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  bar: {height: 5, borderRadius: 3, backgroundColor: 'rgba(226,222,255,0.16)', overflow: 'hidden', marginTop: 14},
  fill: {height: 5, borderRadius: 3, backgroundColor: light.colors[0]},
});
