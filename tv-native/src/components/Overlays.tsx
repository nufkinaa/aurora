// The layer above the navigator: the words that pass (toasts) and the one panel that may be open
// (overlay.ts says which). Screens never draw these themselves.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, BackHandler, Linking, StyleSheet, Text, TVFocusGuideView, useWindowDimensions, View} from 'react-native';
import Btn from './Btn';
import Field from './Field';
import Line from './Line';
import RecommendSheet from './RecommendSheet';
import Sheet, {Say, sheetStyles, Wrong} from './Sheet';
import TitleMenu from './TitleMenu';
import TrailerFrame, {TrailerState} from './Trailer';
import {UpdateReadySheet, UpdateSheet} from './UpdateSheet';
import WrongSheet from './WrongSheet';
import {api} from '../api';
import {ReportContext, reportContext, reportPeek} from '../clientContext';
import {focusedBox, useKeyTrap} from '../focus';
import type {ActionItem, Choose} from '../overlay';
import {closeOverlay, useOverlay} from '../overlay';
import {resolvePartyRoute} from '../party';
import {pushScreen, rootNav} from '../rootNav';
import {onMove, whenSettled} from '../settle';
import {showToast, useToasts} from '../toast';
import {prepareTrailer, ResolvedTrailer} from '../trailers';
import {track} from '../usage';
import theme from '../theme';

const {colors, spacing} = theme;
// Lower than this share of the screen, a focused element reaches into the toasts' place at the foot.
const TOAST_FOOT = 0.84;
const REST_MS = 120;

// At the foot of the screen, or at its top while what has the focus is down there: words never lie on it.
function Toasts() {
  const list = useToasts();
  const [high, setHigh] = useState<boolean | null>(null);
  const {height} = useWindowDimensions();
  const up = list.length > 0;
  useEffect(() => {
    if (!up) return;
    const place = () => {
      if (!focusedBox((_x, y, _w, h) => setHigh(y + h > height * TOAST_FOOT))) setHigh(false);
    };
    place();
    let off = () => {};
    const stop = onMove(() => {
      off();
      off = whenSettled(place, REST_MS);
    });
    return () => {
      stop();
      off();
      setHigh(null);
    };
  }, [up, height]);
  if (!up || high == null) return null;
  return (
    <View style={[styles.toasts, high ? styles.toastsHigh : styles.toastsLow]} pointerEvents="none">
      {list.map(t => (
        <View key={t.id} style={styles.toast}>
          <Text style={styles.toastText} numberOfLines={2}>
            {t.text}
          </Text>
        </View>
      ))}
    </View>
  );
}

// ---- a short list of things to do, or a question and its answers -----------------------------------------
function ActionsSheet({title, sub, body, items}: {title: string; sub?: string; body?: string; items: ActionItem[]}) {
  return (
    <Sheet title={title} sub={sub} onClose={closeOverlay}>
      {body ? <Say>{body}</Say> : null}
      {items.map((it, i) => (
        <Line
          key={it.label}
          uiId={it.uiId || 'actions.pick'}
          label={it.label}
          value={it.tag}
          danger={it.danger}
          focus={i === 0}
          onPress={() => {
            closeOverlay();
            it.onPress();
          }}
        />
      ))}
    </Sheet>
  );
}

// ---- one of several ---------------------------------------------------------------------------------------
function ChooseSheet({title, sub, options, value, onPick}: Choose) {
  const at = Math.max(0, options.findIndex(o => o.id === value));
  return (
    <Sheet title={title} sub={sub} onClose={closeOverlay}>
      {options.map((o, i) => (
        <Line
          key={o.id}
          label={o.label}
          sub={o.sub}
          value={o.value}
          on={o.id === value}
          focus={i === at}
          onPress={() => {
            closeOverlay();
            if (o.id !== value) onPick(o.id);
          }}
        />
      ))}
    </Sheet>
  );
}

// (Back while an answer is on its way: it is not this panel's to close, or to open a film over, what is up by then)
const useHere = () => {
  const here = useRef(true);
  useEffect(() => () => void (here.current = false), []);
  return here;
};

// ---- something is wrong ------------------------------------------------------------------------------
const QUICK = ["It won't play", 'It stops or freezes', 'It is the wrong movie or episode'];
function ReportSheet({hint}: {hint?: string}) {
  const [more, setMore] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // exactly what is shown is what goes
  const [facts, setFacts] = useState<ReportContext | null>(null);
  const here = useHere();
  const sending = useRef(false); // (OK twice: one report)
  const send = async (words: string) => {
    if (!words.trim() || sending.current) return;
    sending.current = true;
    setBusy(true);
    setErr('');
    try {
      await api.report(`${words.trim()}${hint ? `\n\n(${hint})` : ''}`, facts || reportContext('tv'), rootNav().profileName);
      track('feat', {f: 'report'});
      if (here.current) closeOverlay();
      showToast('Sent. Thank you.');
    } catch (e) {
      const no = (e as Error).message || 'That did not work. Try again.';
      if (!here.current) return showToast(no); // (else they think it was sent)
      setErr(no);
      setBusy(false);
      sending.current = false;
    }
  };
  return (
    <Sheet title="What went wrong?" sub={hint} onClose={closeOverlay} footer={err ? <Wrong>{err}</Wrong> : null}>
      {more ? (
        <>
          <Field multiline numberOfLines={3} value={text} onChangeText={setText} placeholder="In a few words" onSubmitEditing={() => send(text)} style={styles.report} />
          <View style={sheetStyles.answers}>
            <Btn wide primary uiId="report.send" label="Send" busy={busy} onPress={() => send(text)} />
          </View>
        </>
      ) : (
        <>
          {QUICK.map((q, i) => (
            <Line key={q} label={q} focus={i === 0} uiId="report.send" onPress={() => send(q)} />
          ))}
          <Line label="Something else" onPress={() => setMore(true)} />
        </>
      )}
      <Say faint>What was playing and your last steps go along, never what you typed.</Say>
      <Line label={facts ? 'Hide it' : 'See what goes along'} uiId="report.peek" onPress={() => setFacts(f => (f ? null : reportContext('tv')))} />
      {facts ? (
        <Text style={styles.facts} numberOfLines={18}>
          {reportPeek(facts, {steps: 8})}
        </Text>
      ) : null}
    </Sheet>
  );
}

// ---- watch together ------------------------------------------------------------------------------------
function JoinSheet() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const here = useHere();
  const join = async () => {
    const c = code.trim().toUpperCase();
    if (c.length < 4 || busy) return;
    setBusy(true);
    setErr('');
    let away = false;
    const route = await resolvePartyRoute(c, () => (away = true));
    if (!here.current) return;
    if (!route) {
      setErr(away ? "Can't reach Aurora. Check your connection, or give it a moment." : 'Nobody is watching with that code.');
      return setBusy(false);
    }
    track('feat', {f: 'party_join'});
    closeOverlay();
    pushScreen('Player', {...route, party: c});
  };
  return (
    <Sheet title="Watch together" sub="The four letters are on the other screen." onClose={closeOverlay}>
      <Field
        style={styles.code}
        value={code}
        onChangeText={t => setCode(t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4))}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={4}
        placeholder="ABCD"
        onSubmitEditing={join}
      />
      {err ? <Wrong>{err}</Wrong> : null}
      <View style={sheetStyles.answers}>
        <Btn wide primary uiId="party.join" label="Join" busy={busy} onPress={join} />
      </View>
    </Sheet>
  );
}

// ---- the trailer, over the whole screen -------------------------------------------------------------------
// Apple's when the title has one, else a YouTube trailer resolved on this TV (trailers.ts). A source that
// fails sends us back for the next one, twice at most.
function TrailerModal({
  ids,
  title,
  imdbId,
  type,
  year,
}: {
  ids: string[];
  title: string;
  imdbId?: string | null;
  type: 'movie' | 'show';
  year?: number | null;
}) {
  const [trailer, setTrailer] = useState<ResolvedTrailer | null>(null);
  const [phase, setPhase] = useState<'resolving' | 'loading' | 'playing' | 'none'>('resolving');
  const [attempt, setAttempt] = useState(0);
  const attemptRef = useRef(0);
  useKeyTrap(true);
  useEffect(() => {
    track('feat', {f: 'trailer'});
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      closeOverlay();
      return true;
    });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    let live = true;
    setPhase('resolving');
    setTrailer(null);
    prepareTrailer({imdbId, type, title, year, youtubeIds: ids}) // ready already when the page pre-resolved it
      .then(r => {
        if (!live) return;
        setTrailer(r);
        setPhase(r ? 'loading' : 'none');
      })
      .catch(() => live && setPhase('none'));
    return () => {
      live = false;
    };
  }, [ids, imdbId, type, title, year, attempt]);
  const onState = useCallback((s: TrailerState) => {
    if (s === 'playing') setPhase('playing');
    else if (s === 'waiting') setPhase('loading');
    else if (s === 'ended') closeOverlay();
    else if (s === 'error') {
      setTrailer(null);
      if (attemptRef.current >= 2) setPhase('none');
      else setAttempt(++attemptRef.current);
    }
  }, []);
  const ytId = trailer?.ytId || ids[0] || null;
  return (
    <View style={styles.trailerRoot}>
      {trailer ? (
        <TrailerFrame key={trailer.uri} trailer={trailer} muted={false} style={styles.trailerFrame} onState={onState} />
      ) : null}
      {phase === 'resolving' || phase === 'loading' ? (
        <View style={styles.trailerWait} pointerEvents="none">
          <ActivityIndicator color={colors.white} size="large" />
        </View>
      ) : null}
      {phase === 'none' ? (
        <View style={[styles.trailerWait, styles.trailerErr]} pointerEvents="none">
          <Say>There is no trailer for this one.</Say>
        </View>
      ) : null}
      <TVFocusGuideView autoFocus trapFocusUp trapFocusDown trapFocusLeft trapFocusRight style={styles.trailerHead}>
        <Text style={styles.trailerTitle} numberOfLines={1}>
          {title}
        </Text>
        {ytId ? (
          <Btn
            small
            label="Open in YouTube"
            onPress={() => {
              Linking.openURL(`vnd.youtube:${ytId}`).catch(() =>
                Linking.openURL(`https://www.youtube.com/watch?v=${ytId}`).catch(() => {}),
              );
            }}
          />
        ) : null}
        <Btn small label="Close" onPress={closeOverlay} hasTVPreferredFocus />
      </TVFocusGuideView>
    </View>
  );
}

export default function Overlays() {
  const o = useOverlay();
  return (
    <>
      {o?.kind === 'peek' ? <TitleMenu item={o.item} onRemove={o.onRemove} /> : null}
      {o?.kind === 'report' ? <ReportSheet hint={o.hint} /> : null}
      {o?.kind === 'join' ? <JoinSheet /> : null}
      {o?.kind === 'update' ? <UpdateSheet info={o.info} /> : null}
      {o?.kind === 'updateReady' ? <UpdateReadySheet info={o.info} /> : null}
      {o?.kind === 'trailer' ? <TrailerModal ids={o.ids} title={o.title} imdbId={o.imdbId} type={o.type} year={o.year} /> : null}
      {o?.kind === 'actions' ? <ActionsSheet title={o.title} sub={o.sub} body={o.body} items={o.items} /> : null}
      {o?.kind === 'choose' ? <ChooseSheet {...o} /> : null}
      {o?.kind === 'recommend' ? <RecommendSheet title={o.title} imdbId={o.imdbId} /> : null}
      {o?.kind === 'replace' ? <WrongSheet libraryId={o.libraryId} title={o.title} context={o.context} onClose={o.onClose} /> : null}
      {o?.kind === 'panel' ? o.panel : null}
      <Toasts />
    </>
  );
}

const full = {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0} as const;
const styles = StyleSheet.create({
  toasts: {position: 'absolute', left: 0, right: 0, alignItems: 'center', gap: 8, zIndex: 600, elevation: 600},
  toastsLow: {bottom: 30},
  toastsHigh: {top: 30},
  toast: {maxWidth: '70%', paddingVertical: 11, paddingHorizontal: 20, borderRadius: 14, backgroundColor: 'rgba(26,24,44,0.97)', boxShadow: '0 14px 40px rgba(0,0,0,0.5)'},
  toastText: {color: colors.text, fontSize: 17, lineHeight: 23, fontWeight: '600'},
  report: {minHeight: 92, textAlignVertical: 'top'},
  facts: {color: colors.textDim, fontSize: 12, lineHeight: 17, fontFamily: 'monospace'},
  code: {fontSize: 34, lineHeight: 42, fontWeight: '700', letterSpacing: 12},
  trailerRoot: {...full, zIndex: 500, elevation: 500, backgroundColor: colors.black},
  trailerFrame: full,
  trailerWait: {...full, alignItems: 'center', justifyContent: 'center'},
  trailerErr: {backgroundColor: colors.black, paddingHorizontal: 80},
  trailerHead: {
    ...full,
    bottom: undefined,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.pageX,
    paddingTop: spacing.pageY,
    paddingBottom: 40,
    experimental_backgroundImage: 'linear-gradient(180deg, rgba(5,5,10,0.8), rgba(5,5,10,0))',
  },
  trailerTitle: {flex: 1, color: colors.text, fontSize: 20, lineHeight: 26, fontWeight: '700'},
});
