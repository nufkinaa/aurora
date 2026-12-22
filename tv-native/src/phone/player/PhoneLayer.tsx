// Everything the phone draws over the film: the touch layer and its controls (PhoneGestures,
// PhoneChrome), the menus, the cards at the end, and what the player has to say. The film itself and
// every rule behind these presses are the player's (playback/).
import React, {useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Animated, Easing, Image, ScrollView, Share, StyleSheet, Text, View} from 'react-native';
import {getBaseUrl, imgSrc} from '../../api';
import {AUDIO_FX_KEYS, AUDIO_FX_NAMES, AUDIO_FX_NOTES} from '../../audioFx';
import Focusable from '../../components/Focusable';
import Icon, {IconName} from '../../components/Icon';
import {FR_WORDS} from '../../franchiseRules';
import {nextHost, party, REACTIONS, sendPartyReaction} from '../../party';
import {waitingWords} from '../../partySync';
import {Flash, Reactions} from '../../playback/face/over';
import {canLower, getAnother, tellTrouble, tellWrongIntro, tryLoading, useOthers, whoIsThis} from '../../playback/parts/asks';
import {isEpisode, lineOf, nameOf} from '../../playback/parts/label';
import {trackOn} from '../../playback/parts/subtitles';
import {swarmNow} from '../../playback/parts/swarm';
import {STOPPED} from '../../playback/recovery';
import {resyncMode, undoable} from '../../playback/resync';
import {fmt, NO_FILE, Session, Track} from '../../playback/session';
import {audioName} from '../../playback/subTracks';
import {SubStylePreview} from '../../playerOptions';
import {WORDS as REPLACE_WORDS} from '../../replaceLogic';
import {nextChoice, readStyle, styleLabel, SUB_STYLE_KEYS, SUB_STYLE_NAMES, SubStyleKey} from '../../subStyle';
import theme from '../../theme';
import {phoneNative} from '../native';
import {E as GLASS, E_EDGE_THICK as EDGE} from '../old/theme';
import PhoneChrome from './PhoneChrome';
import PhoneGestures from './PhoneGestures';
import type {PhoneShell} from './usePhoneShell';

const {colors, radius, spacing} = theme;
const THUMB_W = 144;
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const PANEL = {cc: 'sound', speed: 'speed', settings: 'gear', party: 'together'} as const;

export default function PhoneLayer({p, shell, fxWhy}: {p: Session; shell: PhoneShell; fxWhy: string | null}) {
  const s = p.s;
  if (s.loadErr || s.error) return <Failed p={p} />;
  if (!s.uri) return <Waiting p={p} />;
  if (shell.inPip) return null;
  const swarm = p.isTorrent && s.buffering ? swarmNow(p) : null;
  const free = !s.panel && !s.upNext;
  return (
    <>
      {s.buffering && !s.stop ? (
        <View style={[styles.fill, styles.busy, p.isTorrent && styles.busyWash]} pointerEvents="none">
          <ActivityIndicator color={colors.white} size="large" />
          {swarm ? (
            <>
              <Text style={styles.busyTitle}>{swarm.title}</Text>
              <Text style={styles.busySub}>{swarm.sub}</Text>
            </>
          ) : null}
        </View>
      ) : null}
      {s.flash ? <Flash key={s.flash.n} paused={s.flash.paused} /> : null}
      {s.hint ? <Jump key={s.hint.n} dir={s.hint.dir} label={s.hint.label} /> : null}
      <Touch p={p} shell={shell} />
      {s.controls ? <Chrome p={p} shell={shell} /> : null}
      {s.skip && free ? (
        <Focusable uiId="player.skipintro" round light onPress={p.skipNow} style={[styles.skipIntro, {bottom: s.controls ? 144 : 56}]}>
          <Text style={styles.skipIntroText}>{s.skip === 'recap' ? 'Skip recap' : 'Skip intro'}</Text>
          <Icon name="skip" size={18} color={colors.bg} />
        </Focusable>
      ) : null}
      {s.waiting.length && s.party ? (
        <View style={styles.partyWait} pointerEvents="none">
          <Text style={styles.partyWaitText} numberOfLines={1}>
            {waitingWords(s.waiting)}
          </Text>
        </View>
      ) : null}
      <Reactions p={p} />
      <Menus p={p} shell={shell} fxWhy={fxWhy} />
      {s.upNext ? <UpNextCard p={p} /> : s.series ? <SeriesCard p={p} /> : null}
      {s.stop && free && !s.slow ? <StopCard p={p} /> : null}
      {s.slow && free ? <SlowCard p={p} /> : null}
      <Says p={p} />
    </>
  );
}

// ---------------------------------------------------------------- the touch and the controls
const Touch = ({p, shell}: {p: Session; shell: PhoneShell}) => (
  <PhoneGestures
    width={shell.width}
    height={shell.height}
    now={() => p.cur}
    duration={() => p.dur}
    armed={!!p.s.uri}
    locked={shell.locked}
    thumb={p.s.pics}
    thumbWidth={THUMB_W}
    onTap={() => (p.s.panel ? p.close() : p.s.controls ? p.hide() : p.show())}
    onSkip={p.skip}
    onSeek={sec => {
      p.show();
      p.looseSeek = true;
      p.seekTo(sec);
    }}
    onFit={f => {
      shell.setFit(f);
      p.tell(f === 'fill' ? 'Filling the screen' : 'Fitting the picture');
    }}
  />
);

const Chrome = ({p, shell}: {p: Session; shell: PhoneShell}) => {
  const s = p.s;
  const intro = p.intro || p.autoIntro;
  return (
    <PhoneChrome
      title={nameOf(p)}
      subtitle={lineOf(p)}
      badges={[p.isTorrent ? 'STREAM' : null, s.onServer ? 'OPTIMIZED' : null].filter(Boolean) as string[]}
      paused={s.paused}
      shown={s.seekPreview ?? s.current}
      duration={s.duration}
      bufPct={s.duration ? Math.min(100, (s.buffered / s.duration) * 100) : 0}
      band={intro && intro.end > intro.start ? intro : null}
      marks={[intro?.start, intro?.end, p.credits].filter((t): t is number => t != null && isFinite(t) && t > 0)}
      locked={shell.locked}
      fit={shell.fit}
      landscape={shell.landscape}
      hasSubs={s.tracks.length > 0}
      subsOff={!s.subKey}
      rate={s.rate}
      party={s.party ? `${s.party.members.length} · ${s.party.code}` : null}
      next={s.next ? s.next.label : null}
      pip={phoneNative.pipSupported()}
      thumb={s.pics}
      thumbWidth={THUMB_W}
      onBack={p.leave}
      onToggle={p.toggle}
      onSkip={p.skip}
      onScrub={sec => {
        if (p.hideTimer) clearTimeout(p.hideTimer);
        p.set({seekPreview: sec});
      }}
      onSeek={sec => {
        p.set({seekPreview: null});
        p.looseSeek = true;
        p.seekTo(sec);
        p.show();
      }}
      onMenu={m => p.open(PANEL[m])}
      onXray={() => whoIsThis(p)}
      onNext={() => s.next && p.goNext(s.next, false)}
      onLock={on => {
        shell.setLocked(on);
        phoneNative.haptic('confirm');
        p.show();
      }}
      onFit={() => shell.setFit(shell.fit === 'fill' ? 'fit' : 'fill')}
      onRotate={() => shell.turn(!shell.landscape)}
      onPip={() => phoneNative.enterPip()}
      onTouch={p.show}
    />
  );
};

const Jump = ({dir, label}: {dir: number; label: string}) => {
  const a = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    Animated.timing(a, {toValue: 0, duration: 150, delay: 550, useNativeDriver: true, isInteraction: false}).start();
  }, [a]);
  return (
    <Animated.View pointerEvents="none" style={[styles.jump, dir < 0 ? styles.jumpLeft : styles.jumpRight, {opacity: a}]}>
      <Text style={styles.jumpText}>{dir < 0 ? `« ${label}` : `${label} »`}</Text>
    </Animated.View>
  );
};

// ---------------------------------------------------------------- the menus
const MenuTitle = ({icon, label, gap}: {icon: IconName; label: string; gap?: boolean}) => (
  <View style={[styles.menuTitleRow, gap && styles.menuTitleGap]}>
    <Icon name={icon} size={14} color={colors.textDim} />
    <Text style={styles.menuTitle}>{label}</Text>
  </View>
);

type Item = {label: string; tag?: string; on?: boolean; star?: boolean; sub?: string; icon?: IconName; dim?: boolean; onPress: () => void; uiId?: string};
const MenuItem = ({label, tag, on, star, sub, icon, dim, onPress, uiId}: Item) => {
  const name = (
    <Text style={[styles.menuItemText, on && styles.menuItemTextOn, dim && styles.menuItemDim]} numberOfLines={1}>
      {label}
      {star ? <Text style={styles.menuStar}>{'  ★'}</Text> : null}
    </Text>
  );
  return (
    <Focusable round noScale ring="none" highlightColor="rgba(255,255,255,0.17)" uiId={uiId} onPress={onPress} style={styles.menuItem}>
      <Text style={[styles.menuCheck, !on && styles.menuCheckOff]}>✓</Text>
      {icon ? <Icon name={icon} size={14} color={on ? colors.text : colors.textDim} /> : null}
      {sub ? (
        <View style={styles.menuItemCol}>
          {name}
          <Text style={styles.menuSub} numberOfLines={dim ? 2 : 1}>
            {sub}
          </Text>
        </View>
      ) : (
        name
      )}
      {tag ? <Text style={styles.menuTag}>{tag}</Text> : null}
    </Focusable>
  );
};

// (three rows at least, and never past the top of the screen)
const menuHeight = (screen: number) => Math.max(140, Math.min(screen * 0.62, screen * 0.95 - 124));
const Menus = ({p, shell, fxWhy}: {p: Session; shell: PhoneShell; fxWhy: string | null}) => {
  const {panel} = p.s;
  if (!panel) return null;
  return (
    <View style={[styles.menu, {maxHeight: menuHeight(shell.height)}]}>
      {panel === 'sound' ? <SubsMenu p={p} /> : panel === 'speed' ? <SpeedMenu p={p} /> : panel === 'together' ? <PartyMenu p={p} /> : <GearMenu p={p} fxWhy={fxWhy} />}
    </View>
  );
};

const SubsMenu = ({p}: {p: Session}) => {
  const {tracks, subKey, timing, prefs, delays} = p.s;
  const on = trackOn(p);
  const mode = resyncMode({isTorrent: p.isTorrent, url: on?.url});
  const style = readStyle(prefs);
  const pick = (t: Track | null) => {
    p.pickSub(t);
    p.close();
  };
  const late = on ? delays[on.url] || 0 : 0;
  const nudge = (d: number) => on && p.setDelay(on.url, late + d);
  const small = (label: string, says: string, run: () => void) => (
    <Focusable key={label} round noScale ring="none" highlightColor={colors.surfaceHover} accessibilityLabel={says} onPress={run} style={styles.syncBtn}>
      <Text style={styles.syncBtnText} numberOfLines={1}>
        {label}
      </Text>
    </Focusable>
  );
  return (
    <>
      <MenuTitle icon="cc" label="SUBTITLES" />
      <ScrollView style={styles.menuScroll}>
        {on ? (
          <MenuItem
            uiId="player.subtitles.resync"
            label={mode === 'audio' ? 'Match them to the sound' : 'Load them again'}
            tag={timing && !timing.done ? timing.text.replace(/^Listening to the film… /, '') : undefined}
            onPress={p.matchSubs}
          />
        ) : null}
        {on && undoable(mode, on.timing) ? <MenuItem uiId="player.subtitles.undo" label="Back to how they came" onPress={p.unmatchSubs} /> : null}
        <MenuItem uiId="player.subtitles.pick" label="Off" icon="close" on={!subKey} onPress={() => pick(null)} />
        {tracks.map(t => (
          <MenuItem
            key={t.key}
            uiId="player.subtitles.pick"
            label={t.label}
            tag={t.embedded ? 'Embedded' : undefined}
            star={t.star === true}
            sub={t.star === true ? t.starWhy || 'Matches this release' : undefined}
            on={subKey === t.key}
            onPress={() => pick(t)}
          />
        ))}
        {on ? (
          <>
            <MenuTitle icon="forward10" label="SUBTITLE TIMING" gap />
            <View style={styles.syncRow}>
              {[-5, -0.5].map(d => small(`−${Math.abs(d)}s`, `Subtitles ${Math.abs(d)} seconds earlier`, () => nudge(d)))}
              <Text style={styles.syncValue} numberOfLines={1}>{`${late >= 0 ? '+' : '−'}${Math.abs(late).toFixed(1)}s`}</Text>
              {[0.5, 5].map(d => small(`+${d}s`, `Subtitles ${d} seconds later`, () => nudge(d)))}
              {small('Reset', 'Reset subtitle timing', () => p.setDelay(on.url, 0))}
            </View>
          </>
        ) : null}
        <MenuTitle icon="cc" label="SUBTITLE STYLE" gap />
        <View style={styles.stylePreview}>
          <SubStylePreview style={style} sizePx={{S: 14, M: 17, L: 20, XL: 24}[style.subSize]} compact />
        </View>
        {SUB_STYLE_KEYS.filter(k => k !== 'subOpacity' || style.subBg === 'box').map((k: SubStyleKey) => (
          <MenuItem key={k} uiId="player.subtitles.style" label={SUB_STYLE_NAMES[k]} tag={styleLabel(k, style)} onPress={() => p.setPref(k, nextChoice(k, style[k]) as never)} />
        ))}
      </ScrollView>
    </>
  );
};

const SpeedMenu = ({p}: {p: Session}) => (
  <>
    <MenuTitle icon="speed" label="SPEED" />
    <ScrollView style={styles.menuScroll}>
      {SPEEDS.map(rate => (
        <MenuItem
          key={rate}
          uiId="player.speed.pick"
          label={rate === 1 ? 'Normal' : `${rate}×`}
          on={p.s.rate === rate}
          onPress={() => {
            p.set({rate});
            p.close();
          }}
        />
      ))}
    </ScrollView>
  </>
);

const GearMenu = ({p, fxWhy}: {p: Session; fxWhy: string | null}) => {
  const {item, prefs, audioIdx} = p.s;
  const {another} = useOthers(p);
  const dubs = item?.audioTracks || [];
  return (
    <ScrollView style={styles.menuScroll} showsVerticalScrollIndicator={false}>
      <MenuTitle icon="volume" label="AUDIO" />
      {dubs.length > 1
        ? dubs.map(t => (
            <MenuItem
              key={t.index}
              uiId="player.audio.pick"
              label={audioName(t)}
              tag={[t.original ? 'Original' : null, t.codec ? t.codec.toUpperCase() : null, t.channels ? `${t.channels}ch` : null].filter(Boolean).join(' · ')}
              on={audioIdx === t.index}
              onPress={() => {
                p.close();
                p.switchAudio(t.index, audioName(t));
              }}
            />
          ))
        : null}
      {AUDIO_FX_KEYS.map(k => (
        <MenuItem
          key={k}
          uiId={k === 'nightMode' ? 'player.audio.night' : 'player.audio.dialogue'}
          label={AUDIO_FX_NAMES[k]}
          sub={fxWhy || AUDIO_FX_NOTES[k]}
          tag={fxWhy ? 'Not here' : prefs[k] ? 'On' : 'Off'}
          on={!fxWhy && prefs[k] === true}
          dim={!!fxWhy}
          onPress={() => (fxWhy ? p.tell(fxWhy) : p.setPref(k, !prefs[k]))}
        />
      ))}
      {isEpisode(p) ? (
        <>
          <MenuTitle icon="play" label="PLAYBACK" gap />
          <MenuItem uiId="player.autoplay" label="Autoplay next episode" tag={prefs.autoplayNext ? 'On' : 'Off'} onPress={() => p.setPref('autoplayNext', !prefs.autoplayNext)} />
        </>
      ) : null}
      <MenuTitle icon="gear" label="HELP" gap />
      <MenuItem uiId="player.report" label="Report a problem" onPress={() => tellTrouble(p)} />
      {p.intro || p.autoIntro ? <MenuItem uiId="player.report" label="Skip intro is at the wrong place" onPress={() => tellWrongIntro(p)} /> : null}
      {another ? <MenuItem uiId="player.replace" label={REPLACE_WORDS.entry} sub={REPLACE_WORDS.entrySub} onPress={() => getAnother(p)} /> : null}
    </ScrollView>
  );
};

const PartyMenu = ({p}: {p: Session}) => {
  const one = p.s.party;
  const leads = party.role === 'host';
  if (!one) {
    return (
      <>
        <MenuTitle icon="people" label="WATCH TOGETHER" />
        <ScrollView style={styles.menuScroll} showsVerticalScrollIndicator={false}>
          <Text style={styles.partyHint}>
            Start a party and Aurora hands you a four-letter code. Anyone on another device joins with it, and play, pause and jumps stay in step. Everyone on Aurora sees the party on their Home and can join.
          </Text>
          <MenuItem uiId="player.party.start" label="Start a party" onPress={() => p.startParty()} />
          <MenuItem label="Close" onPress={p.close} />
        </ScrollView>
      </>
    );
  }
  const alone = one.members.length < 2;
  const who = one.members.map(m => m.name + (one.host && one.host.id === m.id ? ' (host)' : '') + (m.away ? ' (away)' : '')).join(', ');
  const share = () => {
    const url = `${getBaseUrl() || 'https://nufurora.com'}/#/party/${one.code}`;
    Share.share({message: `Watch ${p.label()} with me on Aurora — ${url}`, url, title: 'Watch together'}).catch(() => {});
  };
  return (
    <>
      <MenuTitle icon="people" label="WATCH TOGETHER" />
      <ScrollView style={styles.menuScroll} showsVerticalScrollIndicator={false}>
        <Text style={styles.partyCode}>{one.code.split('').join(' ')}</Text>
        <Text style={styles.partyHint}>
          {`${who} · ${one.members.filter(m => !m.away).length} watching. On another device: open the invite link, or Join a watch party (on a TV it is under Settings, on the website in the profile menu) and type the code. Anyone can play, pause or jump — everyone follows, and waits for whoever is still loading.`}
        </Text>
        <View style={styles.partyReacts}>
          {REACTIONS.map(e => (
            <Focusable key={e} uiId="player.party.react" round onPress={() => sendPartyReaction(e)} style={styles.partyReactBtn}>
              <Text style={styles.partyReactBtnText}>{e}</Text>
            </Focusable>
          ))}
        </View>
        <MenuItem uiId="player.party.share" label="Share the invite" sub="A link that joins this party, for a chat or a message" onPress={share} />
        {leads && !alone ? <MenuItem uiId="player.party.handover" label={`Leave — ${nextHost()?.name || 'the next one'} hosts`} onPress={p.handOver} /> : null}
        <MenuItem uiId="player.party.end" label={leads ? (alone ? 'End party' : 'End for everyone') : 'Leave party'} onPress={p.endParty} />
        <MenuItem label="Close" onPress={p.close} />
      </ScrollView>
    </>
  );
};

// ---------------------------------------------------------------- the cards
type Press = {label: string; uiId?: string; onPress: () => void};
const Main = ({label, uiId, onPress}: Press) => (
  <Focusable uiId={uiId} round light ring="violet" onPress={onPress} style={styles.btnPrimary}>
    <Text style={styles.btnPrimaryText}>{label}</Text>
  </Focusable>
);
const Other = ({label, uiId, onPress}: Press) => (
  <Focusable uiId={uiId} round onPress={onPress} style={styles.btn}>
    <Text style={styles.btnText}>{label}</Text>
  </Focusable>
);

// The line under the words, full when the count is over.
const CountBar = ({seconds}: {seconds: number}) => {
  const a = useRef(new Animated.Value(0)).current;
  const [whole] = useState(seconds);
  useEffect(() => {
    Animated.timing(a, {toValue: 1, duration: whole * 1000, easing: Easing.linear, useNativeDriver: true, isInteraction: false}).start();
    return () => a.stopAnimation();
  }, [a, whole]);
  return (
    <View style={styles.countBar}>
      <Animated.View style={[styles.countFill, {transform: [{scaleX: a}]}]} />
    </View>
  );
};

const UpNextCard = ({p}: {p: Session}) => {
  const {next, still, countdown, scene} = p.s.upNext!;
  const art = next.kind === 'library' ? imgSrc(`/img/still/${encodeURIComponent(next.id)}`) : null;
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        {art ? (
          <View style={styles.cardStill}>
            <Image source={art} style={styles.cardStillImg} resizeMode="cover" />
          </View>
        ) : null}
        <View style={styles.cardText}>
          <Text style={styles.kicker}>{still ? 'STILL WATCHING?' : 'NEXT EPISODE'}</Text>
          <Text style={styles.cardTitle} numberOfLines={2}>
            {still ? `Up next · ${next.label}` : next.label}
          </Text>
          {countdown != null ? <Text style={styles.cardCount}>{`Starts in ${Math.max(0, countdown)}`}</Text> : null}
          {countdown != null && scene ? <Text style={styles.cardScene}>A scene follows the credits</Text> : null}
        </View>
      </View>
      {countdown != null ? <CountBar key={next.label} seconds={countdown} /> : null}
      <View style={styles.actions}>
        <Main
          uiId={still ? 'player.stillwatching.keep' : 'player.upnext.play'}
          label={still ? '▶  Keep watching' : next.kind === 'stream' ? '▶  Choose episode' : '▶  Play now'}
          onPress={() => p.goNext(next, false)}
        />
        <Other uiId={still ? 'player.stillwatching.done' : 'player.upnext.dismiss'} label={still ? "I'm done" : 'Watch credits'} onPress={p.dismissNext} />
      </View>
    </View>
  );
};

const SeriesCard = ({p}: {p: Session}) => {
  const {plan, countdown} = p.s.series!;
  return (
    <View style={styles.card}>
      <Text style={styles.kicker} numberOfLines={1}>
        {plan.kicker}
      </Text>
      <Text style={styles.cardTitle} numberOfLines={2}>
        {plan.line}
      </Text>
      <View style={styles.actions}>
        <Main
          uiId={plan.primary === 'play' ? 'player.franchise.play' : plan.primary === 'save' ? 'player.franchise.save' : 'player.franchise.open'}
          label={`${plan.primary === 'save' ? '⬇' : '▶'}  ${plan.primaryLabel}`}
          onPress={() => p.goSeries(false)}
        />
        <Other uiId="player.franchise.dismiss" label={countdown != null ? `${FR_WORDS.dismiss} (${countdown})` : FR_WORDS.dismiss} onPress={p.dismissNext} />
      </View>
    </View>
  );
};

const StopCard = ({p}: {p: Session}) => (
  <View style={styles.card}>
    <Text style={styles.cardTitle}>The film stopped</Text>
    <Text style={styles.cardScene}>{STOPPED}</Text>
    <View style={styles.actions}>
      <Main uiId={p.s.stop === 'film' ? 'player.retry' : 'player.stall.retry'} label="Try again" onPress={p.tryAgain} />
      {canLower(p) ? <Other uiId="player.stall.lower" label="Lower quality" onPress={p.lower} /> : null}
      <Other label="Back" onPress={p.leave} />
    </View>
  </View>
);

const SlowCard = ({p}: {p: Session}) => (
  <View style={styles.card}>
    <Text style={styles.cardTitle}>{p.s.slow === 'big' ? 'This file may be too big for this connection' : 'Still loading… this connection is slow'}</Text>
    <View style={styles.actions}>
      <Main uiId="player.slowstart.wait" label="Keep waiting" onPress={p.keepWaiting} />
      {canLower(p) ? <Other uiId="player.slowstart.lower" label="Lower quality" onPress={p.lower} /> : null}
      <Other label="Back" onPress={p.leave} />
    </View>
  </View>
);

// ---------------------------------------------------------------- what it says
const Says = ({p}: {p: Session}) => {
  const {note, timing, panel, controls} = p.s;
  if (note?.act?.uiId === 'player.startover' && !panel) {
    return (
      <View style={[styles.resume, {bottom: controls ? 144 : 56}]}>
        <Image source={imgSrc(`/img/frame/${encodeURIComponent(p.id)}?t=${Math.floor(p.resumed)}`) || undefined} style={styles.resumeFrame} resizeMode="cover" fadeDuration={200} />
        <View style={styles.resumeText}>
          <Text style={styles.resumeK}>RESUMING FROM</Text>
          <Text style={styles.resumeT}>{fmt(p.resumed)}</Text>
        </View>
        <Act p={p} />
      </View>
    );
  }
  const text = note?.text || timing?.text;
  if (!text) return null;
  return (
    <View style={[styles.toast, !!note?.act && styles.toastAct]} pointerEvents={note?.act ? 'box-none' : 'none'}>
      <Text style={styles.toastText}>{text}</Text>
      <Act p={p} />
    </View>
  );
};
const Act = ({p}: {p: Session}) => {
  const act = p.s.note?.act;
  if (!act) return null;
  const run = () => {
    p.hush();
    act.run();
    p.show();
  };
  return (
    <Focusable uiId={act.uiId} round onPress={run} style={styles.resumeBtn}>
      <Text style={styles.resumeBtnText}>{act.label}</Text>
    </Focusable>
  );
};

// ---------------------------------------------------------------- with no film to show
const Quit = ({label, uiId, onPress}: Press) => (
  <Focusable round uiId={uiId} onPress={onPress} style={styles.quit}>
    <Text style={styles.quitText}>{label}</Text>
  </Focusable>
);
const Waiting = ({p}: {p: Session}) => {
  const swarm = p.isTorrent ? swarmNow(p) : null;
  return (
    <View style={[styles.fill, styles.center]}>
      <Text style={styles.loadingTitle} numberOfLines={1}>
        {p.title}
      </Text>
      <ActivityIndicator color={colors.text} size="large" />
      {swarm ? (
        <>
          <Text style={styles.busyTitle}>{swarm.title}</Text>
          <Text style={styles.busySub}>{swarm.sub}</Text>
        </>
      ) : null}
      {p.s.note ? <Text style={styles.busySub}>{p.s.note.text}</Text> : null}
      <Quit label="Cancel" onPress={p.leave} />
    </View>
  );
};
const Failed = ({p}: {p: Session}) => {
  const {loadErr, error} = p.s;
  const retry = loadErr ? loadErr.retry !== false : error !== NO_FILE;
  return (
    <View style={[styles.fill, styles.center]}>
      <Text style={styles.errorText}>{loadErr ? loadErr.title : error}</Text>
      {loadErr?.detail ? <Text style={styles.busySub}>{loadErr.detail}</Text> : null}
      <View style={styles.actions}>
        {retry ? <Quit uiId="player.retry" label="Try again" onPress={() => tryLoading(p)} /> : null}
        <Quit label="Back" onPress={p.leave} />
      </View>
    </View>
  );
};

const fill = {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0} as const;
const styles = StyleSheet.create({
  fill,
  center: {backgroundColor: colors.black, alignItems: 'center', justifyContent: 'center', gap: spacing.lg},
  loadingTitle: {color: colors.text, fontSize: 27, fontWeight: '900', maxWidth: '70%', textAlign: 'center', marginBottom: spacing.sm},
  errorText: {color: colors.text, fontSize: 20, fontWeight: '700', textAlign: 'center', paddingHorizontal: spacing.xl},
  quit: {backgroundColor: colors.surface, paddingVertical: 12, paddingHorizontal: 32},
  quitText: {color: colors.text, fontSize: 16, fontWeight: '700'},
  busy: {alignItems: 'center', justifyContent: 'center', gap: spacing.md},
  busyWash: {backgroundColor: 'rgba(5,6,12,0.82)'},
  busyTitle: {color: colors.text, fontSize: 20, fontWeight: '800', textAlign: 'center'},
  busySub: {color: colors.textDim, fontSize: 16, fontWeight: '600', textAlign: 'center', marginTop: -spacing.sm, paddingHorizontal: spacing.xl},
  jump: {position: 'absolute', top: '46%', backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 999, paddingVertical: 12, paddingHorizontal: 28},
  jumpRight: {right: '12%'},
  jumpLeft: {left: '12%'},
  jumpText: {color: colors.white, fontSize: 32, fontWeight: '900', textShadowColor: 'rgba(0,0,0,0.8)', textShadowOffset: {width: 0, height: 2}, textShadowRadius: 20},

  menu: {
    position: 'absolute',
    right: 16,
    bottom: 104,
    borderRadius: radius.l,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    minWidth: 280,
    maxWidth: 400,
    // the room's hue over a near-black body (no blur over moving video), and the strong edge
    backgroundColor: GLASS.thick,
    experimental_backgroundImage: 'linear-gradient(140deg, rgba(104,86,226,0.26) 0%, rgba(16,15,30,0) 48%, rgba(70,200,150,0.18) 100%)',
    ...EDGE,
  },
  menuScroll: {flexGrow: 0},
  menuTitleRow: {flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: spacing.sm, marginLeft: 12},
  menuTitle: {color: colors.textDim, fontSize: 12, fontWeight: '800', letterSpacing: 2},
  menuTitleGap: {marginTop: spacing.md},
  menuItem: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 12, paddingHorizontal: 12, marginBottom: 1},
  // (there on every row, seen on the chosen one, so that the words line up)
  menuCheck: {width: 18, color: colors.text, fontSize: 14, fontWeight: '800'},
  menuCheckOff: {opacity: 0},
  menuTag: {color: colors.textDim, fontSize: 12, fontWeight: '700', marginLeft: 'auto'},
  menuItemText: {color: colors.textDim, fontSize: 14, fontWeight: '700', flexShrink: 1},
  menuItemTextOn: {color: colors.text},
  menuItemDim: {opacity: 0.5},
  menuStar: {color: colors.star, fontSize: 12, fontWeight: '900'},
  menuItemCol: {flexShrink: 1},
  menuSub: {color: colors.textDim, fontSize: 12, fontWeight: '600', marginTop: 2},
  // wraps by whole buttons, never inside a word
  syncRow: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs, marginBottom: spacing.sm},
  syncBtn: {flexGrow: 1, flexShrink: 0, minWidth: 52, paddingHorizontal: 8, backgroundColor: colors.surface, paddingVertical: 10, alignItems: 'center', justifyContent: 'center'},
  syncBtnText: {color: colors.text, fontSize: 14, fontWeight: '800'},
  syncValue: {minWidth: 62, flexShrink: 0, textAlign: 'center', color: colors.text, fontSize: 14, fontWeight: '800'},
  stylePreview: {marginHorizontal: 8, marginTop: 4, marginBottom: 6},

  card: {position: 'absolute', right: 16, bottom: 104, backgroundColor: 'rgba(13,14,24,0.97)', borderRadius: radius.l, padding: spacing.lg, maxWidth: 460, borderWidth: 1, borderColor: colors.line},
  kicker: {color: colors.accent, fontSize: 14, fontWeight: '900', letterSpacing: 2},
  cardTitle: {color: colors.text, fontSize: 20, fontWeight: '800', marginVertical: spacing.sm},
  cardHead: {flexDirection: 'row', alignItems: 'center', gap: spacing.md},
  cardStill: {width: 128, height: 72, borderRadius: radius.s, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.06)'},
  cardStillImg: {width: '100%', height: '100%'},
  cardText: {flexShrink: 1},
  cardCount: {color: colors.text, fontSize: 14, fontWeight: '800', fontVariant: ['tabular-nums']},
  cardScene: {color: colors.textDim, fontSize: 13, fontWeight: '600', marginTop: 4},
  countBar: {height: 3, borderRadius: 2, marginTop: spacing.md, backgroundColor: 'rgba(255,255,255,0.14)', overflow: 'hidden'},
  countFill: {width: '100%', height: '100%', backgroundColor: colors.accent, transformOrigin: 'left'},
  actions: {flexDirection: 'row', gap: spacing.md, marginTop: spacing.sm},
  btn: {backgroundColor: colors.surface, paddingVertical: 12, paddingHorizontal: 22},
  btnText: {color: colors.text, fontSize: 16, fontWeight: '700'},
  btnPrimary: {backgroundColor: colors.white, paddingVertical: 12, paddingHorizontal: 30},
  btnPrimaryText: {color: colors.bg, fontSize: 16, fontWeight: '800'},

  partyCode: {color: colors.text, fontSize: 40, fontWeight: '900', letterSpacing: 6, marginBottom: spacing.sm},
  partyHint: {color: colors.textDim, fontSize: 14, lineHeight: 20, marginBottom: spacing.md},
  partyReacts: {flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.md},
  partyReactBtn: {width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.08)'},
  partyReactBtnText: {fontSize: 26},
  partyWait: {
    position: 'absolute',
    top: '22%',
    alignSelf: 'center',
    paddingVertical: 10,
    paddingHorizontal: 22,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(10,11,20,0.82)',
    borderWidth: 1,
    borderColor: 'rgba(139,123,255,0.5)',
  },
  partyWaitText: {color: colors.white, fontSize: 16, fontWeight: '700'},

  skipIntro: {position: 'absolute', right: spacing.pageX, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.white, paddingVertical: 11, paddingHorizontal: 22},
  skipIntroText: {color: colors.bg, fontSize: 16, fontWeight: '800'},
  resume: {
    position: 'absolute',
    left: spacing.pageX,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: 'rgba(13,14,24,0.72)',
    borderRadius: radius.l,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 6,
    paddingRight: spacing.sm,
    opacity: 0.92,
  },
  resumeFrame: {width: 80, height: 45, borderRadius: radius.s, backgroundColor: colors.bgRaised},
  resumeText: {minWidth: 70},
  resumeK: {color: colors.textDim, fontSize: 9, fontWeight: '800', letterSpacing: 1.4},
  resumeT: {color: colors.text, fontSize: 16, fontWeight: '800', marginTop: 1},
  resumeBtn: {backgroundColor: colors.surface, paddingVertical: 7, paddingHorizontal: 14},
  resumeBtnText: {color: colors.textDim, fontSize: 13, fontWeight: '700'},
  toast: {
    position: 'absolute',
    bottom: 24,
    alignSelf: 'center',
    maxWidth: '70%',
    backgroundColor: 'rgba(13,14,24,0.94)',
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    paddingVertical: 10,
    paddingHorizontal: 22,
  },
  toastAct: {flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 6, paddingRight: 8},
  toastText: {color: colors.text, fontSize: 16, fontWeight: '700', textAlign: 'center'},
});
