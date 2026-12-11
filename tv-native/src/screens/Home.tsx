// Home, built from 02-home.md.
//
// THE PAGE SCROLLS; THE HERO SCROLLS AWAY WITH IT AND NEVER SHRINKS.
//
// That is the site's own structure (§1.5): `.hero` is `min-height: 76vh`, the
// rows are appended after it (`home.js:232-233`), and there is no sticky, no
// scroll-linked transform and no height animation anywhere in the hero block. On
// a TV there is no scrollbar, so the mapping is: *scroll offset* → *which shelf
// holds focus*. The artwork is a fixed layer; the hero lockup and the shelves are
// ONE sliding column above it. Press DOWN and the hero travels off the top
// exactly as the page would carry it away.
//
// The 0.42-height hero this screen used to draw, and the "budget" that argued for
// it, are void — they reasoned about the previous app, not the site (RULES rule
// 13 · SPEC/99-open.md §I.3). So is the compact caption that named the focused
// card: the site puts labels on the cards that have them (wide, episode, up-next)
// and nothing at all on a poster, and Card now does the same.
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {View, Text, Image, StyleSheet, ActivityIndicator, Animated, AppState, Easing, PixelRatio} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import {Star} from '../play/Star';
import {useWrappedShortcut, WRAPPED_SHORTCUT} from '../wrappedSeason';
import Row, {shelfGeom, ShelfMemory} from '../components/Row';
import NavRail from '../components/NavRail';
import {Empty, ErrorState} from '../components/States';
import TrailerFrame, {HERO_TRAILER_COVER, TrailerHandle, TrailerState} from '../components/Trailer';
import {api, artPath, ART_LADDER, audienceOf, getBaseUrl, historyGeneration, imgSrc, ImgSource, keptHomeText, sameParties, serverCanBlur, Home as HomeData, HeroItem, HomeRow, PartySummary} from '../api';
import {itemKey, Look, locksFor, mergeHome, Mode, visibleMoves} from '../homeMerge';
import {lookOf} from '../homeLook';
import {expectedAudience, markLaunch, Primed, primedSnapshot, saveSnapshot, snapshotHome, usable, whenSnapshot} from '../homeSnapshot';
import {checkForUpdate, holdPromptFor, onUpdateReady, updateReady, UpdateInfo} from '../update';
import {currentRouteName} from '../rootNav';
import {syncHomeScreen, useHomeScreenLinks} from '../homeScreen';
import {canNavigate} from '../navLock';
import {openItem} from '../openItem';
import {openUpdate, openUpdateReady, overlayOpen} from '../overlay';
import {isLite, measureOnce} from '../perfTier';
import {prepareTrailer, ResolvedTrailer} from '../trailers';
import {resolvePartyRoute} from '../party';
import {warmItem, warmSections} from '../prefetch';
import {artIdle, artForget, limits as artLimits} from '../artPrefetch';
import {prefetchable} from '../cardArt';
import {restWindow, rowWindow} from '../rowWindow';
import {
  HOME_WINDOW,
  EST_SHELF_H,
  EST_WIDE_H,
  Layout,
  Win,
  layoutOf,
  nextWindow,
  restOffset,
  sameWin,
  spacerHeight,
  stepToward,
  visibleBetween,
} from '../homeWindow';
import {onMessage, setHomeOnScreen} from '../realtime';
import {showToast} from '../toast';
import {loadPrefs} from '../storage';
import {track} from '../usage';
import {
  focusJustMoved,
  pressMovedFocus,
  onRailClose,
  onRailOpen,
  railOpen,
  requestRailOpen,
  useFocusFallback,
  useIsLive,
  useTVKeys,
} from '../focus';
import {defer, useSlide} from '../motion';
import {isSettled, whenSettled} from '../settle';
import {fixOn, nativeOn} from '../render';
import {isFrozen, isMid, trailerAllowed, traceValue} from '../qa';
import {traceDerived, useTraces} from '../qaExtra';
import {artFadeAt, artFadeStops, COL_TOP_ID, colRowId, columnTargets} from '../homeMath';
import AuroraHeroArt from '../specs/AuroraHeroArtNativeComponent';
import AuroraSlideColumn, {Commands as ColumnCommands} from '../specs/AuroraSlideColumnNativeComponent';
import AuroraTextLayer from '../specs/AuroraTextLayerNativeComponent';
import {useApp} from '../AppContext';
import {useRouteShown} from '../useRouteShown';
import {RootStackParamList} from '../navigation';
import theme, {useTvMetrics} from '../theme';
import {homeUsable} from '../telemetry'; // [analytics]
import {emptyHomeLine} from '../browseCopy';
import {useMe} from '../navSection';
import {isShowAll, withShowAll} from '../householdRecs'; // [household]
import {noteShown, onHouseholdChanged} from '../householdLive'; // [household]

const {colors, fontSize, spacing, radius, motion} = theme;

// The left scrim the title sits on, and the ambient veil the artwork dissolves
// into. The veil is the real background brought forward rather than an opaque
// --bg ramp: painting the page colour over the foot of the art is the mistake
// screens.css:13-20 calls out by name — the covered band is the one place with no
// ambient light in it, so the join reads as a horizon line.
//
// ONE picture, not two: hero-side.png (stretched over the left 72%) and then
// ambient-veil.png (the whole window) are precomposed by tools/gen_ambient.py
// into hero-scrim.png — "over" is associative, so the pair drawn as one layer
// is the same picture, one full-screen layer of fill fewer on every frame.
// tools/check_baked.py: at most 2 levels of 255 from the pair, over any art.
// (Detail and Sources still draw the pair; they sit on a different veil.)
const HERO_SCRIM = require('../assets/hero-scrim.png');

const EASE = Easing.bezier(0.2, 0.7, 0.2, 1);

// screens.css:32-43 and :85-89. Two treatments, cross-faded on one boolean:
// "focus is still on the hero's own buttons" vs "focus is down in the shelves".
//
// A library still (`/img/still/…`) is a real video frame and the site keeps it
// SHARP (`.hero-backdrop.sharp`); poster-derived art gets the depth-of-field
// blur. `brightness()` is transcribed as the black scrim the value implies —
// 0.55 → α 0.45 at rest, 0.58 → α 0.42 once scrolled — rather than as the --bg
// wash this screen used to paint, which is the darkening the CSS rejects.
//
// LESS DIM (elia, 2026-10-10: "less dim hero + shadow behind the text"). The
// whole-picture black went from 0.45 / 0.42 to 0.18: the photo reads as a
// photo. What keeps the words readable is local now: the baked left ramp and
// foot veil (hero-scrim.png), unchanged, and a text shadow on every line of
// the lockup (drawn by the text renderer: no layer, no blur view).
const REST = {blur: 1, dim: 0.18};
const SCROLLED = {blur: 2, dim: 0.18};
// How long after the billboard first appears the first trailer lookup waits
// (see the prepare in Home): the launch's first pictures go first.
const FIRST_PREP_DELAY_MS = 2000;

// THE BLUR IS DONE BY THE SERVER. `blurRadius` made Android run Fresco's
// iterative box blur on the decoded 1920×1080 backdrop — a copy of the whole
// bitmap plus a native blur, once per layer, on every rotation (the
// FrescoBackgroundExecutor bursts measured on the Mi TV). The server makes
// the same picture once and caches it (src/lib/imgvariant.js `?blur=`: the
// identical two-pass box at the source's resolution, then 1280 wide like the
// site's billboard), so the box only decodes a 1280×720 JPEG.
//
// The radius asked for is the one Android would have used, in SOURCE pixels:
// ReactImageView.setBlurRadius takes (dp × density, truncated) / 2, with two
// iterations — 1 px for REST and 2 px for SCROLLED on a 1080p set. A radius
// that comes to 0 on a low-density screen meant "no blur" there, and still
// does (the original, as before).
const deviceBlurPx = (dp: number) => Math.floor(Math.floor(dp * PixelRatio.get()) / 2);
// The site caps the billboard at 1280 (public/js/ui.js heroArtWidth).
const heroPx = (dpWidth: number) => {
  const px = Math.min(1280, Math.ceil(dpWidth * PixelRatio.get()));
  return ART_LADDER.find(s => px <= s) || 1280;
};
type ArtLayer = {src: ImgSource; deviceBlur: number};
type HeroLayers = {rest: ArtLayer; scrolled: ArtLayer | null};
function heroLayers(raw: string, dpWidth: number): HeroLayers | null {
  const plain = imgSrc(raw);
  if (!plain) return null;
  // A library still is a real video frame and stays SHARP in both states: one layer.
  if (plain.uri.includes('/img/still')) return {rest: {src: plain, deviceBlur: 0}, scrolled: null};
  const layer = (dp: number): ArtLayer => {
    const r = deviceBlurPx(dp);
    if (r <= 0) return {src: plain, deviceBlur: 0};
    const path = serverCanBlur() ? artPath(raw, heroPx(dpWidth), r) : null;
    // a host the server does not proxy, or a server too old to blur: on the box, as before
    return path ? {src: imgSrc(path) || plain, deviceBlur: 0} : {src: plain, deviceBlur: dp};
  };
  return {rest: layer(REST.blur), scrolled: layer(SCROLLED.blur)};
}

const HeroArt = React.memo(function HeroArtLayer({
  art,
  scrolledArt,
  atTop,
  h,
  cover,
  children,
}: {
  art: HeroLayers;
  // The SCROLLED layer's picture (the same pick's), or null while it is not
  // wanted. It is invisible (opacity 0) while focus is up here, so it is not
  // mounted until focus goes down to the shelves, and it is not carried along
  // as the billboard rotates (rotation only happens up here): a rotation
  // decodes ONE picture, the one on show. When focus leaves the hero it is
  // mounted for the current pick and decodes while it fades in — under a
  // layer that is itself fading out with the scroll.
  scrolledArt: HeroLayers | null;
  atTop: Animated.Value;
  h: number;
  // The trailer layer, drawn over the art and UNDER the scrims, so the lockup
  // stays readable while the picture moves.
  children?: React.ReactNode;
  // HERO_TRAILER_COVER only, and only while a trailer is mounted: the opacity
  // of a COPY of the art drawn over the trailer (Trailer.tsx says why). The
  // same picture, the same box and the same blur as the art under the hole.
  cover?: Animated.AnimatedInterpolation<number> | null;
}) {
  // A still stays sharp in both states, so it needs one layer; blurred art needs
  // two, because the blur is baked into each picture and cannot be animated.
  const dim = atTop.interpolate({inputRange: [0, 1], outputRange: [SCROLLED.dim, REST.dim]});
  const scrolled = scrolledArt?.scrolled || null;
  return (
    <View style={[styles.artLayer, {height: h}]} pointerEvents="none">
      <Image
        source={art.rest.src}
        style={styles.art}
        resizeMode="cover"
        blurRadius={art.rest.deviceBlur}
        fadeDuration={260}
      />
      {art.scrolled && scrolled ? (
        <Animated.Image
          source={scrolled.src}
          style={[styles.art, {opacity: atTop.interpolate({inputRange: [0, 1], outputRange: [1, 0]})}]}
          resizeMode="cover"
          blurRadius={scrolled.deviceBlur}
          fadeDuration={0}
        />
      ) : null}
      {children}
      {cover ? (
        <Animated.Image
          source={art.rest.src}
          style={[styles.art, {opacity: cover}]}
          resizeMode="cover"
          blurRadius={art.rest.deviceBlur}
          fadeDuration={0}
        />
      ) : null}
      <Animated.View style={[styles.artDim, {opacity: dim}]} />
      <Image source={HERO_SCRIM} style={styles.artScrim} resizeMode="stretch" fadeDuration={0} />
    </View>
  );
});

// =============================================================================
// THE NATIVE BILLBOARD AND COLUMN (render.ts `nativeOn.hero`, off by default;
// docs/qa/native-lab/). With the switch on, two Fabric views stand where the
// JS ones stand:
//
//   NativeHeroArt  one AuroraHeroArt view for HeroArt's five layers (same
//                  sources, same dims, the art fade's two stops); the trailer
//                  layer is still its React child.
//   NativeColumn   an AuroraSlideColumn where the Animated.View column was. It
//                  slides itself, inside the focus change, to the target Home
//                  measured for the shelf focus landed in (`targets`), and the
//                  art follows its offset and its hero/shelves state natively.
//
// Everything else is Home's own code in both: every number (the art's addresses
// and blur, the targets from the measured layout — homeMath.ts / homeWindow.ts),
// the lockup, buttons and dots, the trailer, the rotation, `isTop`, the mounted
// shelves. toRow / toHero still run on every focus; their `slideTo` hands the
// target to the native column, which ignores one it is already heading to — so
// a layout the native side had not been told of yet (the column growing after
// the first commit, `settling`) still lands where the JS column would.
// Not with HERO_TRAILER_COVER (off in this build): the native art has no cover.
// =============================================================================
const NATIVE_HERO = nativeOn.hero && !HERO_TRAILER_COVER;

const headersJson = (src: ImgSource) => (src.headers ? JSON.stringify(src.headers) : '');

const NativeHeroArt = React.memo(function NativeHeroArtLayer({
  art,
  scrolledArt,
  h,
  heroH,
  link,
  children,
}: {
  art: HeroLayers;
  scrolledArt: HeroLayers | null;
  h: number;
  heroH: number;
  link: string;
  children?: React.ReactNode;
}) {
  // The same condition HeroArt mounts its second <Image> on.
  const scrolled = art.scrolled && scrolledArt?.scrolled ? scrolledArt.scrolled : null;
  const {fadeOutAt, fadeInAt} = artFadeStops(heroH);
  return (
    <AuroraHeroArt
      style={[styles.artLayer, {height: h}]}
      pointerEvents="none"
      link={link}
      restUri={art.rest.src.uri}
      restHeadersJson={headersJson(art.rest.src)}
      restBlur={art.rest.deviceBlur}
      scrolledUri={scrolled ? scrolled.src.uri : ''}
      scrolledHeadersJson={scrolled ? headersJson(scrolled.src) : ''}
      scrolledBlur={scrolled ? scrolled.deviceBlur : 0}
      restDim={REST.dim}
      scrolledDim={SCROLLED.dim}
      fadeOutAt={fadeOutAt}
      fadeInAt={fadeInAt}>
      {children}
    </AuroraHeroArt>
  );
});

type ColumnApi = {setTargets: (next: number[]) => void; slideTo: (to: number) => void};
// Holds `targets` as its OWN state, so a layout event re-renders this wrapper
// and commits one prop — not Home (its `children` keep their identity, so React
// does not walk the shelves again).
function NativeColumn({
  link,
  api,
  onReady,
  style,
  onLayout,
  pointerEvents,
  children,
}: {
  link: string;
  api: React.MutableRefObject<ColumnApi | null>;
  onReady: () => void;
  style?: React.ComponentProps<typeof AuroraSlideColumn>['style'];
  onLayout?: React.ComponentProps<typeof AuroraSlideColumn>['onLayout'];
  pointerEvents?: React.ComponentProps<typeof AuroraSlideColumn>['pointerEvents'];
  children?: React.ReactNode;
}) {
  const [targets, setTargets] = useState<number[]>([]);
  const host = useRef<React.ElementRef<typeof AuroraSlideColumn> | null>(null);
  // Registered in the LAYOUT phase and followed by one `onReady` (Home's
  // syncTargets). As a passive effect it lost a race on the Mi TV (lab,
  // 2026-10-10): the first onLayout events reached JS before the effect had run,
  // found no api, and the column held no targets until a later layout.
  useLayoutEffect(() => {
    api.current = {
      setTargets: next =>
        setTargets(prev => (prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next)),
      slideTo: to => {
        if (host.current) ColumnCommands.slideTo(host.current, to);
      },
    };
    onReady();
    return () => {
      api.current = null;
    };
  }, [api, onReady]);
  return (
    <AuroraSlideColumn ref={host} style={style} pointerEvents={pointerEvents} link={link} targets={targets} onLayout={onLayout}>
      {children}
    </AuroraSlideColumn>
  );
}
let columnLinks = 0;
// The column and the art: the JS views, or the native ones (NATIVE_HERO).
const Column = (NATIVE_HERO ? NativeColumn : Animated.View) as React.ComponentType<Record<string, unknown>>;

// ---- the first frame, from the last answer ---------------------------------
// Home's last answer for this profile, kept on the box (homeSnapshot.ts), when
// it may be painted now: this profile's, this server's, at most a day old,
// filtered for the audience the profile has now. null: wait for the server.
function snapshotFor(profileId: string, got: Primed | undefined): {home: HomeData; audience: string; at: number} | null {
  if (!got || !got.rec) return null;
  const audience = expectedAudience(profileId, audienceOf(profileId), got.lock);
  if (!usable(got.rec, {server: getBaseUrl(), profileId, audience, now: Date.now()})) return null;
  const home = snapshotHome<HomeData>(got.rec);
  return home ? {home, audience: got.rec.audience, at: got.rec.at} : null;
}
// No press for this long with the new answer only partly on screen: the
// shelves on screen take it, slot by slot (homeMerge.ts "idle").
const IDLE_APPLY_MS = 5000;
// After focus lands somewhere new: the shelves that have left the screen take
// the new answer ("quiet" again, with the new view) once the slide has ended.
const VIEW_SETTLE_MS = 700;

export default function Home({
  navigation,
}: NativeStackScreenProps<RootStackParamList, 'Home'>) {
  const {profileId, switchProfile} = useApp();
  // a kids profile's empty Home says why (browseCopy.ts emptyHomeLine)
  const emptyLine = emptyHomeLine(useMe(profileId)?.kids?.maxAge ?? null);
  const {width, height, heroH, heroPadBottom, heroTitle, safeBottom} = useTvMetrics();
  // FIRST FRAME: the box's copy of the last answer, when it may be painted
  // (read ahead during boot — App.tsx primeSnapshot); else the loading state,
  // as before, until the server answers.
  const first = useRef<ReturnType<typeof snapshotFor> | undefined>(undefined);
  if (first.current === undefined) first.current = snapshotFor(profileId, primedSnapshot(profileId));
  const [data, setData] = useState<HomeData | null>(first.current ? first.current.home : null);
  const dataRef = useRef(data);
  dataRef.current = data;
  // The newest answer from the server, and whether part of it still waits for
  // a natural moment (homeMerge.ts). `shownAud`: whom what is on screen was
  // filtered for — an answer filtered for someone else is taken whole.
  const freshRef = useRef<HomeData | null>(null);
  const pendingRef = useRef(false);
  const shownAud = useRef<string | null>(first.current ? first.current.audience : null);
  const takeFreshRef = useRef<(h: HomeData) => void>(() => {});
  // usage stats: this screen's content is on (routeTiming.ts)
  useRouteShown(data !== null);
  const [error, setError] = useState('');
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  // Watch parties running on the server right now — a Join pill per party in
  // the hero band (the site's party strip).
  const [parties, setParties] = useState<PartySummary[]>([]);
  // Bumped by the error state's Retry, so the fetch below re-runs.
  const [reload, setReload] = useState(0);
  // Where focus goes if it is ever lost — see focus.ts. The ref is attached to
  // the loading state's Switch profile button AND to the hero's Play button:
  // it used to live only on the former, so once Home loaded the registered
  // fallback pointed at nothing and a focused card unmounting (long-press ✕ on
  // Continue Watching) left the remote dead at the stack root.
  const escape = useRef(null);
  useFocusFallback(escape);
  // Pushed screens freeze RENDERING (freezeOnBlur), not JS timers — gate the
  // hero rotation on this screen actually being the live one, so it stops
  // burning JS-thread time behind Detail and the Player.
  const live = useIsLive();

  // Also refetched when the screen regains focus (throttled): Continue
  // Watching is exactly what changed while you were away in the player, and
  // without this the row showed boot-time data until the app restarted.
  const lastFetch = useRef(0);
  // The library changed on the server (a download landed, a rescan): the rows
  // are asked for again through the very path a return to Home uses. The
  // WAIT is realtime.ts's now (one message to the screens however many the
  // server sent, after a random moment — a blink when Home is the screen
  // being looked at, which is what this effect tells it; never while a film
  // plays): by the time this runs it is time to read. When Home is not the
  // live screen nothing is fetched at all — the throttle is simply lifted, so
  // the next return to Home re-reads.
  const [libTick, setLibTick] = useState(0);
  const liveRef = useRef(live);
  liveRef.current = live;
  useEffect(() => {
    setHomeOnScreen(live);
    return () => setHomeOnScreen(false);
  }, [live]);
  useEffect(() => {
    const off = onMessage('library_updated', () => {
      lastFetch.current = 0;
      if (!liveRef.current) return;
      console.log('[live] home: library changed, rows re-read');
      setLibTick(n => n + 1);
    });
    return off;
  }, []);
  // [household] a recommendation arrived, or one was hidden / sent: the rows
  // are read again the same way (householdLive.ts)
  useEffect(
    () =>
      onHouseholdChanged(() => {
        lastFetch.current = 0;
        if (!liveRef.current) return;
        console.log('[live] home: household recommendations changed, rows re-read');
        setLibTick(n => n + 1);
      }),
    [],
  );
  // the watch history this Home was read after (api.ts historyGeneration):
  // anything played, removed or marked on this TV since — the player above
  // all — and the rows are read again, however recent the last read
  const readGen = useRef(-1);
  useEffect(() => {
    if (!live) return;
    const fresh = !!data && Date.now() - lastFetch.current < 15000 && readGen.current === historyGeneration();
    // Home shown again (BACK from a title page): the shelf that held focus,
    // and whether the rows are read again (shelfPin.ts then holds the focused
    // title where it was).
    if (data) console.log(`[home] live shelf=${curRow.current} reread=${fresh ? 'no' : 'yes'}`);
    if (fresh) return;
    let on = true;
    lastFetch.current = Date.now();
    readGen.current = historyGeneration();
    api
      .home(profileId)
      .then(h => {
        if (!on) return;
        // merged in under the "don't move what the viewer is looking at" rule
        takeFreshRef.current(h);
        // [household] what the row shows is not news for the arrival toast
        noteShown(h.rows.find(r => r.id === 'household')?.items as never);
        // the TV's own home screen follows: Continue watching + recommendations
        syncHomeScreen(h.rows, profileId);
      })
      .catch(e => on && !data && setError(String(e?.message || e)));
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileId, reload, live, libTick]);

  // A new build is offered as a sheet the viewer has to answer — on every
  // return to Home and every half hour while browsing, so it is not missed.
  // "Later" buys ten minutes, not the whole run (elia: it has to be
  // noticeable, so people actually upgrade).
  const lastOffer = useRef(0);
  const firstOffer = useRef(true);
  useEffect(() => {
    if (!live) return;
    let on = true;
    const offer = async () => {
      const u = await checkForUpdate();
      if (!on || !u) return;
      setUpdate(u);
      // A TV that can update itself quietly (Android 12+) is given a day to
      // do so — the build is fetched now and installed when the app leaves
      // the screen — before the viewer is asked. Settings still shows it.
      if (await holdPromptFor(u)) return;
      if (!on) return;
      if (overlayOpen() || Date.now() - lastOffer.current < 10 * 60000) return;
      lastOffer.current = Date.now();
      openUpdate(u);
    };
    // (the launch's first run waits 4 s, as it always did — Home may now have
    // its shelves in the first frame, from the box's copy)
    const t = setTimeout(offer, data && !firstOffer.current ? 1500 : 4000);
    firstOffer.current = false;
    const iv = setInterval(offer, 30 * 60000);
    // A quietly-fetched build says it is ready: once per version, and never
    // over the player or another sheet — it waits for a quiet moment.
    let askedFor = '';
    const askRestart = () => {
      const info = updateReady();
      if (!on || !info || askedFor === info.version) return;
      if (overlayOpen() || currentRouteName() === 'Player') return;
      askedFor = info.version;
      openUpdateReady(info);
    };
    onUpdateReady(() => setTimeout(askRestart, 800));
    const ready = setInterval(askRestart, 20000);
    return () => {
      on = false;
      onUpdateReady(null);
      clearInterval(ready);
      clearTimeout(t);
      clearInterval(iv);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live]);

  // Parties: once on arrival, then live over the socket.
  useEffect(() => {
    if (!live) return;
    let on = true;
    // The same list is the same state: every return to Home asks, and the
    // usual answer (no parties) was a new empty array — one more render of
    // the whole screen during the fade back.
    const put = (next: PartySummary[]) => setParties(prev => (sameParties(prev, next) ? prev : next));
    const load = () => api.parties().then(d => on && put(d.parties || [])).catch(() => {});
    load();
    const off = onMessage('party_list', d => on && put((d.parties as PartySummary[]) || []));
    const off2 = onMessage('welcome', load);
    return () => {
      on = false;
      off();
      off2();
    };
  }, [live]);
  const joinParty = useCallback(
    async (p: PartySummary) => {
      const route = await resolvePartyRoute(p.code);
      if (!route || !canNavigate(navigation)) return;
      track('feat', {f: 'party_join'});
      navigation.push('Player', {...route, party: p.code});
    },
    [navigation],
  );

  // Once Home is up, warm the other sections quietly (prefetch.ts).
  useEffect(() => {
    if (data) warmSections();
  }, [data]);

  const openDetail = useCallback((item: HeroItem) => openItem(navigation, item), [navigation]);
  // [household] a card of "Recommended by your household" opens its title; the
  // trailing tile opens the Show all page
  const openHousehold = useCallback(
    (item: HeroItem) => {
      if (isShowAll(item)) {
        if (canNavigate(navigation)) navigation.push('Household', undefined);
        return;
      }
      openItem(navigation, item);
    },
    [navigation],
  );
  // A press on one of Aurora's entries on the TV's home screen. "play" is the
  // Continue watching row: a library film goes straight to the player (its
  // card in the app opens the title page; here the viewer asked to resume).
  const openFromLauncher = useCallback(
    (action: 'play' | 'detail', item: HeroItem) => {
      const libraryFilm = item.type === 'movie' && item.source !== 'stream' && !String(item.id).startsWith('torrent|');
      if (action === 'play' && libraryFilm) {
        navigation.push('Player', {id: item.id, title: item.title});
        return;
      }
      // A "New: …" entry or notification for a downloaded episode
      // (homeScreen.ts landedItem): straight into the player, even when the
      // library did not say which show it belongs to.
      const libraryEpisode = !item.type && item.season != null && item.episode != null && !String(item.id).startsWith('torrent|');
      if (action === 'play' && libraryEpisode && !item.showId) {
        if (!canNavigate(navigation)) return;
        navigation.push('Player', {
          id: item.id,
          title: `${item.showTitle || item.title} · S${item.season} E${item.episode}`,
          epTitle: item.title && !/^Episode \d+$/.test(item.title) ? item.title : undefined,
        });
        return;
      }
      openItem(navigation, item);
    },
    [navigation],
  );
  // the player asks for the title first thing (its item, with this box's
  // play decision): asked now, while Home draws, the player finds it in
  // api.ts's memo instead of waiting a round trip for it
  const warmFromLauncher = useCallback(
    (action: 'play' | 'detail', item: HeroItem) => {
      if (action !== 'play' || item.source === 'stream' || String(item.id).startsWith('torrent|')) return;
      if (item.type === 'show') return; // a show's page decides the episode
      api.item(item.id, profileId || undefined).catch(() => {});
      // the row is "Continue watching": a resume, landed on a keyframe (playback/keyframes.ts)
      api.keyframes(item.id).catch(() => {});
    },
    [profileId],
  );
  useHomeScreenLinks(openFromLauncher, warmFromLauncher);
  const heroPlay = useCallback(
    (item: HeroItem) => {
      if (!canNavigate(navigation)) return;
      // Library movie (or a stream card the server matched to a copy on
      // disk) → straight to the player.
      const copy = item.type === 'movie' ? (item.source !== 'stream' ? item.id : item.inLibrary) : null;
      if (copy) {
        navigation.push('Player', {id: copy, title: item.title});
        return;
      }
      // Everything else opens the title page, which presses its own Play
      // only for a copy on disk (a show's next episode you hold — Detail
      // `play`, playBest.ts playPress); a title not on disk is left on Save &
      // watch, focused: nothing downloads, and nothing streams, without the
      // person's own press (the website's billboard opens the page too).
      navigation.push('Detail', {item, play: true});
    },
    [navigation],
  );
  // A Continue Watching card: what you were watching, resumed at once. A
  // library film used to open its title page first, so resuming it took a
  // second press there (the TV's own home-screen row already went straight
  // in); episodes and streams always did.
  const playContinue = useCallback(
    (item: HeroItem) => {
      const libraryFilm = item.type === 'movie' && item.source !== 'stream' && !!item.id && !String(item.id).startsWith('torrent|');
      if (libraryFilm) {
        if (!canNavigate(navigation)) return;
        navigation.push('Player', {id: item.id, title: item.title});
        return;
      }
      openItem(navigation, item);
    },
    [navigation],
  );

  // ---- the sliding column --------------------------------------------------
  const ty = useSlide();
  // Where the column was last sent. Every card focus calls toRow, so a step
  // ALONG a shelf used to start the page spring again with the target it
  // already had — one native animation start per keypress for no movement
  // (and, mid-slide, a restart of the slide from zero velocity). The spring is
  // started only when the target is a different one; nothing but `slideTo`
  // moves this value, so it is always at, or on its way to, `tyTarget`.
  const tyTarget = useRef(0);
  // (NATIVE_HERO) the native column, and the string its art finds it by.
  const columnApi = useRef<ColumnApi | null>(null);
  const columnLink = useRef(`home-${++columnLinks}`).current;
  const slideTo = useCallback(
    (y: number) => {
      if (y === tyTarget.current) return;
      tyTarget.current = y;
      // (QA `freeze on,mid`: the column stops half way, to be captured still)
      const to = isMid() ? y / 2 : y;
      // The native column has usually started for this target already, inside
      // the focus change; it ignores one it is already heading to.
      if (NATIVE_HERO) columnApi.current?.slideTo(to);
      else ty.to(to);
    },
    [ty],
  );
  // Made once, not per render (a new interpolation is a new animated node
  // attached to the view each time Home renders).
  const artFadeOpacity = useMemo(
    () =>
      ty.value.interpolate({
        inputRange: [-Math.round(heroH * 0.9), -Math.round(heroH * 0.3), 0],
        outputRange: [0, 1, 1],
        extrapolate: 'clamp',
      }),
    [ty, heroH],
  );
  // Each shelf's y inside the column, measured rather than computed: a Continue
  // Watching row is shorter than a poster row, so there is no single row height.
  const rowY = useRef<number[]>([]);
  // The column's full height, so the slide can be clamped to it. Re-measured as
  // `reach` mounts more shelves.
  const colH = useRef(0);
  // Everything above the focused row stays mounted (you can always come back up)
  // and Row does its own card windowing, so this only stops the whole catalogue
  // mounting at once on first paint.
  //
  // THE FIRST COMMIT MOUNTS TWO SHELVES, NOT FOUR. At rest the hero takes 66%
  // of the screen and only the first shelf shows; shelves 3 and 4 were 12
  // more cards (and 12 more poster requests) in the commit that has to put the
  // first picture on screen. `reach` starts at 1 and goes to 3 — where it
  // always started — one frame after the rows first draw, as a transition.
  //
  // What that must not break, and why it does not:
  //  - DOWN finds a shelf. The first DOWN lands on shelf 0 and the second on
  //    shelf 1; both are in the first commit. Shelf 2 is wanted by the third
  //    press at the earliest, a held key's second repeat (≥ 0.5 s later); the
  //    growth is asked for one frame after the first draw, and toRow asks for
  //    it too (index + 3, as before).
  //  - Where a shelf comes to rest. toRow clamps the slide to the column's
  //    height, and for a frame or two the column is two shelves short: a DOWN
  //    in that window would rest shelf 0 a little low. So the one layout in
  //    which the column grows to its usual height re-runs the slide for the
  //    shelf that holds focus (`settling`, below) — the same target the old
  //    first commit gave.
  const [reach, setReach] = useState(1);
  const settling = useRef(false);
  // The shelf that holds focus (-1: the hero band).
  const curRow = useRef(-1);
  const rowsRef = useRef<HomeRow[]>([]);
  rowsRef.current = data?.rows || [];
  // ---- the vertical window (homeWindow.ts) ---------------------------------
  // OFF unless HOME_WINDOW: then `win` never changes and every shelf up to
  // `reach` is mounted, as above. ON: shelves outside `win` that have been
  // measured stand as spacers of their measured height (renderRow), so the
  // column's height, every rowY and so every slide target stay what they were.
  const [win, setWin] = useState<Win>({from: 0, to: 3});
  // What is committed, for the press that comes before the next commit.
  const winShown = useRef(win);
  const reachShown = useRef(reach);
  // Each shelf's measured height, by row id (a re-read of Home may reorder).
  const rowH = useRef(new Map<string, number>()).current;
  // What each shelf remembers while it is a spacer (Row.tsx ShelfMemory).
  const shelfStore = useRef(new Map<string, ShelfMemory>()).current;
  // The column as the window maths sees it: measured heights where a shelf
  // has been laid out, Row's pitch where it has not (below everything mounted).
  const layoutNow = useCallback(
    (): Layout =>
      layoutOf(
        rowY.current[0] ?? heroH,
        rowsRef.current.map(r => (r.items.length === 0 ? 0 : rowH.get(r.id) ?? (r.id === 'continue' ? EST_WIDE_H : EST_SHELF_H))),
        safeBottom,
        height,
        spacing.pageY,
      ),
    [heroH, safeBottom, height, rowH],
  );
  // One step of the window toward where focus needs it: ONE shelf mounted and
  // one dropped per commit, as a transition; the commit's effect (below) asks
  // for the next step a frame later, until there is nothing left to do.
  const pump = useCallback(() => {
    if (!HOME_WINDOW) return;
    const L = layoutNow();
    if (!L.tops.length) return;
    const cur = winShown.current;
    const rows = rowsRef.current;
    const f = curRow.current;
    const next = stepToward(cur, nextWindow(cur, f, L), f, i => !!rows[i] && rowH.has(rows[i].id));
    if (next === cur) return;
    defer(() => {
      setWin(w => (sameWin(w, next) ? w : next));
      setReach(r => (next.to > r ? next.to : r));
    });
  }, [layoutNow, rowH]);
  useEffect(() => {
    winShown.current = win;
    reachShown.current = reach;
    if (!HOME_WINDOW) return;
    const raf = requestAnimationFrame(pump);
    return () => cancelAnimationFrame(raf);
  }, [win, reach, pump]);
  // ---- hero rotation -------------------------------------------------------
  // home.js:168-173 — one title every 9s, and `holdUntil` freezes it for 15s
  // after the viewer moves it themselves.
  //
  // DIVERGENCE, stated: the site also skips a beat while focus is inside the
  // hero's info block (`!info.contains(document.activeElement)`). On the web
  // focus is usually nowhere, so that reads as "pause while they are engaging
  // with it". On a TV focus is ALWAYS somewhere, and at rest it is on this very
  // Play button — so transcribed literally the hero would never rotate at all.
  // The intent ports, the test does not: rotate while the hero is on screen,
  // hold for 15s after a press, and stop once focus is down in the shelves.
  const [heroIdx, setHeroIdx] = useState(0);
  const heroIdxRef = useRef(0);
  heroIdxRef.current = heroIdx;
  const holdUntil = useRef(0);
  const swap = useRef(new Animated.Value(1)).current;
  const swapX = useMemo(() => swap.interpolate({inputRange: [0, 1], outputRange: [52, 0]}), [swap]);

  // The site's `.scrolled` boolean, which is the ONLY thing scroll changes there.
  const atTop = useRef(new Animated.Value(1)).current;
  const isTop = useRef(true);
  // Which pick the SCROLLED art layer shows (HeroArt): -1 until focus first
  // leaves the hero, then the pick on show at the moment it left.
  //
  // WHEN it is mounted (settle, then enrich): mounting it is a 1280×720 decode,
  // and it used to start in the very press that leaves the hero — the first
  // DOWN, competing with the slide. But the art layer fades out with the
  // scroll and is gone (opacity 0) by 0.9·heroH, which is less than the slide
  // to the first shelf: on a page with two shelves or more the scrolled layer
  // cannot be seen at rest from ANY shelf, only in transit, under a layer that
  // is fading. So it waits until focus has rested (settle.ts) and is not
  // mounted at all for a viewer who is back on the hero before that. Where
  // the art DOES still show at the resting place (`artShows`: a page so short
  // that the column cannot travel that far) it is mounted at once, as before.
  const [scrolledIdx, setScrolledIdx] = useState(-1);
  const scrolledWait = useRef<(() => void) | null>(null);
  useEffect(() => () => scrolledWait.current?.(), []);
  const setTop = useCallback(
    (next: boolean, artShows = true) => {
      if (next === isTop.current) return;
      isTop.current = next;
      scrolledWait.current?.();
      scrolledWait.current = null;
      if (!next) {
        const at = heroIdxRef.current;
        if (artShows) defer(() => setScrolledIdx(at));
        else {
          scrolledWait.current = whenSettled(() => {
            scrolledWait.current = null;
            defer(() => setScrolledIdx(at));
          });
        }
      }
      // (NATIVE_HERO: the native art runs this fade itself, from the column's focus change)
      if (NATIVE_HERO) return;
      // (QA `freeze on,mid`: the fade down stops half way, to be captured still)
      if (isMid() && !next) {
        Animated.timing(atTop, {toValue: 0.5, duration: motion.med, easing: EASE, useNativeDriver: true, isInteraction: false}).start();
        return;
      }
      Animated.timing(atTop, {
        toValue: next ? 1 : 0,
        duration: motion.med,
        easing: EASE,
        useNativeDriver: true,
        isInteraction: false,
      }).start();
    },
    [atTop],
  );

  const heroes = data?.hero?.length ? data.hero : data?.rows?.[0]?.items?.slice(0, 1) || [];

  useEffect(() => {
    if (heroes.length < 2 || !live) return;
    const t = setInterval(() => {
      // (`freeze on` from the QA receiver: the timer ticks but never turns — qa.ts)
      if (isFrozen()) return;
      if (!isTop.current || Date.now() < holdUntil.current || trailerBusy.current) return;
      setHeroIdx(i => (i + 1) % heroes.length);
    }, 9000);
    return () => clearInterval(t);
  }, [heroes.length, live]);

  // ---- the billboard trailer (site: heroTrailer.js) ------------------------
  // A pick that has held still for 4.5s (elia, 2026-10-08) cross-fades to its trailer, muted, for
  // 25s (50s once unmuted), then back to the art and on to the next pick.
  // Anything the viewer does — moving down to the shelves, the rotation
  // moving, leaving the screen — ends it at once. The player exists only
  // while a trailer plays. What plays is resolved first (trailers.ts: Apple's
  // trailer, else a YouTube one resolved on this TV); a title with neither
  // stays on its art, quietly, for the rest of the visit.
  const [trailer, setTrailer] = useState<{t: ResolvedTrailer; key: number} | null>(null);
  const [trailerOn, setTrailerOn] = useState(false);
  const [unmuted, setUnmuted] = useState(false);
  const trailerFade = useRef(new Animated.Value(0)).current;
  // HERO_TRAILER_COVER (Trailer.tsx): the video's layer is absent at 0 and
  // wholly there from the first step of the fade; the art's copy is absent at
  // 0, at full strength at that same first step, and fades out to 1.
  const holeOpacity = useMemo(
    () => trailerFade.interpolate({inputRange: [0, 0.001, 1], outputRange: [0, 1, 1]}),
    [trailerFade],
  );
  const coverOpacity = useMemo(
    () => trailerFade.interpolate({inputRange: [0, 0.001, 1], outputRange: [0, 1, 0]}),
    [trailerFade],
  );
  const trailerBusy = useRef(false);
  const trailerGen = useRef(0);
  const trailerHandle = useRef<TrailerHandle | null>(null);
  const capTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedAt = useRef(0);
  const unmutedRef = useRef(false);
  const noTrailer = useRef(new Set<string>()); // YouTube keys and titles that failed once this visit
  const heroTrailersPref = useRef(true);
  useEffect(() => {
    loadPrefs().then(p => {
      heroTrailersPref.current = p.heroTrailers !== false;
    });
  }, []);
  // Trailers are a treat, not a loop. A TV left on Home used to play one
  // after another for as long as it sat there (the usage stats: ~80 trailer
  // starts per visit to Home, and the trailer player's own errors) — each one
  // a YouTube player the box has to run. Two per visit now; coming back to
  // Home starts the count again. And on a box that is struggling as it is
  // (perfTier.ts) there are none: the backdrops still rotate.
  const trailersThisVisit = useRef(0);
  // When the billboard first had a pick to show this run (see the prepare below).
  const heroSince = useRef(0);
  useEffect(() => {
    if (!live) return;
    trailersThisVisit.current = 0;
    // judge the box once Home has had a few seconds to settle
    const t = setTimeout(() => {
      measureOnce();
    }, 5000);
    return () => clearTimeout(t);
  }, [live]);

  const stopTrailer = useCallback(
    // `leaving`: focus is going down to the shelves. Only HERO_TRAILER_COVER
    // reads it: the whole art layer fades out with the scroll in ~0.3 s, and a
    // hole still half open inside a layer that is itself fading is the one
    // case the cover cannot make version-proof — so the art is back over the
    // hole well before that, instead of in 700 ms.
    (advance = false, leaving = false) => {
      trailerGen.current++;
      trailerBusy.current = false;
      if (capTimer.current) clearTimeout(capTimer.current);
      capTimer.current = null;
      unmutedRef.current = false;
      setUnmuted(false);
      if (trailerOnRef.current) {
        trailerOnRef.current = false;
        setTrailerOn(false);
        // The fade, then the player goes. When Home is LEAVING (a press on
        // Play, Details, a card) this screen is frozen a frame later
        // (freezeOnBlur), and a frozen screen does not commit state: the
        // setTrailer(null) waits until Home is shown again, and the old
        // WebView used to sit under the player all film long still decoding
        // behind it. So the trailer is also told to stop for good the moment
        // the fade has finished, and the unmount follows on return.
        const out = HERO_TRAILER_COVER && leaving ? 120 : 700;
        Animated.timing(trailerFade, {toValue: 0, duration: out, useNativeDriver: true, isInteraction: false}).start(() => {
          trailerHandle.current?.cmd('stop');
          setTrailer(null);
        });
        if (advance) {
          holdUntil.current = 0;
          setHeroIdx(i => (i + 1) % Math.max(1, heroes.length));
        }
      } else {
        setTrailer(null);
      }
    },
    [trailerFade, heroes.length],
  );
  const trailerOnRef = useRef(false);
  const armCap = useCallback(() => {
    if (capTimer.current) clearTimeout(capTimer.current);
    const cap = (unmutedRef.current ? 50 : 25) * 1000;
    capTimer.current = setTimeout(() => stopTrailer(true), Math.max(0, startedAt.current + cap - Date.now()));
  }, [stopTrailer]);
  const onTrailerState = useCallback(
    (s: TrailerState) => {
      if (s === 'playing' && !trailerOnRef.current) {
        trailerOnRef.current = true;
        startedAt.current = Date.now();
        setTrailerOn(true);
        trailersThisVisit.current++;
        track('feat', {f: 'trailer_play'});
        Animated.timing(trailerFade, {toValue: 1, duration: 800, useNativeDriver: true, isInteraction: false}).start();
        armCap();
      } else if (s === 'ended') {
        stopTrailer(true);
      } else if (s === 'error') {
        // (TrailerFrame has already reported it and retried a YouTube stream once)
        if (trailer?.t.ytId) noTrailer.current.add(trailer.t.ytId);
        if (trailer?.t.source === 'apple' && trailer.t.imdbId) noTrailer.current.add(trailer.t.imdbId);
        stopTrailer(false);
      }
    },
    [armCap, stopTrailer, trailer, trailerFade],
  );
  // Arm on every new pick; the cleanup is what ends a trailer when the pick
  // changes or the screen goes away.
  const heroNow = heroes[heroIdx % Math.max(1, heroes.length)] || null;
  const heroId = heroNow ? heroNow.id || heroNow.imdbId : null;
  // Bumped when the nav rail closes over the hero: the pick's hold starts
  // again, as for a fresh pick (the rail opening stopped it — below).
  const [railEpoch, setRailEpoch] = useState(0);
  useEffect(() => {
    const hero = heroNow;
    if (hero && !heroSince.current) heroSince.current = Date.now();
    if (!live || !hero || !heroTrailersPref.current) return;
    if (!hero.imdbId || noTrailer.current.has(hero.imdbId)) return;
    if (isLite() || trailersThisVisit.current >= 2) return;
    // (`freeze on` from the QA receiver: as if heroTrailers were off; `on,trailer` lets one start — qa.ts)
    if (!trailerAllowed()) return;
    const gen = ++trailerGen.current;
    trailerBusy.current = false;
    // Resolve NOW, during the hold, not when it ends (elia, 2026-10-09): the
    // 1-2 s of lookups run while the still art shows, so the trailer is ready
    // at 4.5 s. prepareTrailer remembers the answer for the visit.
    //
    // Except in the first 2 s after the billboard first appears (in effect:
    // the first pick of a run), when the lookups wait: at launch they (a
    // metadata read, /api/trailer, and for YouTube the extractor's network and
    // deciphering on a pool thread) ran against the first posters and the hero
    // backdrop on the same few cores.
    // The trailer still cannot start before 4.5 s, and 2 s + the 1-2 s of
    // lookups is inside that; only a lookup slower than 2.5 s now ends later
    // than it did (the 4.5 s timer waits for it, as it always has).
    //
    // AND ONLY AT REST (settle, then enrich). The lookups used to start the
    // moment the pick changed — also when the viewer had turned the slide
    // themselves and was still turning, or pressed DOWN a moment after a
    // rotation: a metadata read, /api/trailer and the extractor then ran
    // against the slide. They now start when focus has been still for
    // SETTLE_MS on the hero; a pick the viewer passes in under that is never
    // looked up. Left for the shelves before that and back in time: the
    // 4.5 s timer starts them itself (the trailer is then later by the
    // lookups, 1-2 s).
    const holdPrep = Math.max(0, heroSince.current + FIRST_PREP_DELAY_MS - Date.now());
    const onHeroAtRest = () => gen === trailerGen.current && isTop.current && !railOpen();
    let prep: Promise<ResolvedTrailer | null> | null = null;
    const startPrep = () => prep || (prep = lookUp());
    const waits: (() => void)[] = [];
    const prepTimer = setTimeout(() => {
      waits.push(
        whenSettled(() => {
          if (onHeroAtRest()) startPrep();
        }),
      );
    }, holdPrep);
    const lookUp = async (): Promise<ResolvedTrailer | null> => {
      let keys: string[] = [];
      try {
        // the keys this TV already knows — what plays if the server is one
        // without /api/trailer (an older nufurora.com) or cannot be asked
        const m = await api.discoverMeta(hero.type === 'show' ? 'series' : 'movie', hero.imdbId!);
        keys = m.trailers || [];
      } catch {}
      if (gen !== trailerGen.current) return null;
      try {
        return await prepareTrailer({
          imdbId: hero.imdbId,
          type: hero.type === 'show' ? 'show' : 'movie',
          title: hero.title,
          year: hero.year,
          youtubeIds: keys,
          maxYoutube: 2,
          skip: noTrailer.current,
        });
      } catch {
        return null;
      }
    };
    const timer = setTimeout(async () => {
      if (!onHeroAtRest()) return;
      trailerBusy.current = true; // holds the rotation while the trailer runs
      const t = await startPrep();
      if (!t && gen === trailerGen.current) noTrailer.current.add(hero.imdbId!);
      // The player is the heaviest thing this screen mounts: not while focus
      // is moving between the hero's buttons — when it has stopped.
      if (t && onHeroAtRest() && !isSettled()) await new Promise<void>(r => waits.push(whenSettled(r)));
      if (!onHeroAtRest() || !t) {
        // (a stop — moving down, the rail — has already let the rotation go)
        if (gen === trailerGen.current) trailerBusy.current = false;
        return;
      }
      setTrailer({t, key: gen});
    }, 4500);
    return () => {
      clearTimeout(prepTimer);
      clearTimeout(timer);
      for (const off of waits) off();
      stopTrailer(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heroId, live, railEpoch]);
  const toggleMute = useCallback(() => {
    if (!trailerOnRef.current) return;
    const next = !unmutedRef.current;
    unmutedRef.current = next;
    setUnmuted(next);
    trailerHandle.current?.cmd(next ? 'unmute' : 'mute');
    if (next) {
      track('feat', {f: 'trailer_unmute'});
      armCap();
    }
  }, [armCap]);

  // screens.css:186-189 — text and poster slide in from the direction of travel,
  // so a change reads as movement rather than as a content swap. 52px at RULE B
  // ×1.0, because a motion offset is not layout geometry.
  useEffect(() => {
    swap.setValue(0);
    Animated.timing(swap, {
      toValue: 1,
      duration: motion.med,
      easing: EASE,
      useNativeDriver: true,
      isInteraction: false,
    }).start();
  }, [heroIdx, swap]);

  const viewMovedRef = useRef<() => void>(() => {});
  const toHero = useCallback(() => {
    curRow.current = -1;
    setTop(true);
    slideTo(0);
    if (HOME_WINDOW) pump();
    viewMovedRef.current();
  }, [setTop, slideTo, pump]);

  // THE HERO'S OWN KEYS (elia, 2026-10-06): RIGHT on the last button and LEFT
  // on the first move the billboard a slide, the way the site's dots do with a
  // mouse; UP from any of its buttons opens the nav rail, and so does LEFT
  // from the first one (elia, 2026-10-08: LEFT is "go to the menu" everywhere
  // else on the screen, so it is here too; RIGHT on the last button still
  // turns the slide). The
  // button that holds focus reports its index; `focusJustMoved` keeps a press
  // that merely moved focus between the buttons from also turning the slide.
  const heroBtn = useRef(-1); // index of the focused hero button, -1 = not in the band
  const heroBtnCount = useRef(2);
  // How many buttons the hero band draws right now — the handler's "last button".
  // Wrapped season (wrappedSeason.ts: gone at 2027-01-01 00:00 in Israel): one more key, the
  // LAST of the band — so every other key keeps the index it always had (the mute key is "2"
  // to the rail's return), and RIGHT on it turns the slide like the last key always did.
  const wrappedKey = useWrappedShortcut();
  heroBtnCount.current = 2 + (trailerOn ? 1 : 0) + Math.min(2, parties.length) + (wrappedKey ? 1 : 0);
  const turnHero = useCallback(
    (dir: 1 | -1) => {
      if (heroes.length < 2) return;
      holdUntil.current = Date.now() + 15000;
      if (trailerBusy.current || trailerOnRef.current) stopTrailer(false);
      setHeroIdx(i => (i + dir + heroes.length) % heroes.length);
    },
    [heroes.length, stopTrailer],
  );
  // The hero button the rail was summoned from (UP / LEFT above), so closing
  // it can tell whether that button is still there.
  const railFromBtn = useRef(-1);
  useTVKeys(
    useCallback(
      (evt: {eventType: string}) => {
        const t = evt.eventType;
        if (heroBtn.current < 0 || !isTop.current) return;
        // Not the press that only just ARRIVED on this button (UP from the
        // first shelf, LEFT / RIGHT between the buttons): JS hears a key when
        // it comes up, after the focus engine has already moved on its
        // key-down, so without this the press that landed on Play also opened
        // the rail — "the menu opens by itself" (focus.ts pressMovedFocus).
        if (pressMovedFocus()) return;
        if (t === 'up' || (t === 'left' && heroBtn.current === 0)) {
          railFromBtn.current = heroBtn.current;
          requestRailOpen();
          return;
        }
        if (focusJustMoved(120)) return;
        if (t === 'right' && heroBtn.current === heroBtnCount.current - 1) turnHero(1);
      },
      [turnHero],
    ),
  );
  // THE RAIL OPENS OVER A TRAILER (Mi TV, 2026-10-09): the start check reads
  // `railOpen()`, but nothing stopped a trailer already running, so it played
  // on behind the panel. Opening the rail now ends it — and any pending hold —
  // by the same path as moving down to the shelves; closing it over the hero
  // re-arms the hold for the pick on show.
  useEffect(() => {
    if (!live) return;
    let stoppedPlaying = false;
    const offOpen = onRailOpen(() => {
      stoppedPlaying = trailerOnRef.current;
      stopTrailer(false);
    });
    const offClose = onRailClose(() => {
      // The rail hands focus back to the button it was opened from; when that
      // was Unmute, it went with the trailer, so Play takes it instead.
      if (stoppedPlaying && railFromBtn.current === 2 && isTop.current) {
        setTimeout(() => (escape.current as {requestTVFocus?: () => void} | null)?.requestTVFocus?.(), 0);
      }
      stoppedPlaying = false;
      railFromBtn.current = -1;
      if (isTop.current) setRailEpoch(e => e + 1);
    });
    return () => {
      offOpen();
      offClose();
    };
  }, [live, stopTrailer]);
  const onHeroBtn = useCallback(
    (i: number) => (f: boolean) => {
      if (f) {
        heroBtn.current = i;
        toHero();
      } else if (heroBtn.current === i) heroBtn.current = -1;
    },
    [toHero],
  );

  // (Row: is focus on shelf `index` now — one stable function for every row)
  const rowHoldsFocus = useCallback((index: number) => curRow.current === index, []);
  const toRow = useCallback(
    (index: number) => {
      curRow.current = index;
      const y = rowY.current[index];
      // The focused row comes to rest at the page's top inset — "scroll until
      // this row is at the top", which is what a viewer does on the site. The
      // hero travels off above it.
      //
      // CLAMPED to the end of the content, because a real scroller cannot travel
      // past its own bottom. Without this the last few rows each slid to the top
      // and left a screenful of dead space under them — measured on the Streamer,
      // and it reads as a broken page rather than as the end of one.
      // (restOffset: the same formula the window is derived from.)
      const rest = restOffset(y, colH.current, height, spacing.pageY);
      // Does the art still show where this shelf comes to rest? (see setTop)
      setTop(false, y == null || rest < Math.round(heroH * 0.9));
      if (trailerBusy.current || trailerOnRef.current) stopTrailer(false, true);
      if (y == null) {
        if (HOME_WINDOW) pump();
        return;
      }
      // Should never print: a shelf that the slide from where the column was
      // to where it is going brings into the viewport is not mounted — the
      // commits are running more presses late than the margin allows for.
      // (adb logcat -s ReactNativeJS | grep "\[home\] behind")
      const v = visibleBetween(-tyTarget.current, rest, layoutNow());
      if (v) {
        const from = HOME_WINDOW ? winShown.current.from : 0;
        const to = HOME_WINDOW ? Math.min(reachShown.current, winShown.current.to) : reachShown.current;
        const rows = rowsRef.current;
        let missing = false;
        for (let i = v.from; i <= v.to && !missing; i++) {
          // (with the window on, a shelf outside it that was never measured is still mounted)
          missing = i > reachShown.current || (HOME_WINDOW && (i < from || i > to) && !!rows[i] && rowH.has(rows[i].id));
        }
        if (missing) console.log(`[home] behind row=${index} visible=${v.from}..${v.to} mounted=${from}..${to}`);
      }
      slideTo(-rest);
      // Mounting another shelf changes what is mounted, so it goes off the input
      // path — a held DOWN must never wait for a row to render.
      if (HOME_WINDOW) pump();
      else defer(() => setReach(r => (index + 3 > r ? index + 3 : r)));
    },
    [setTop, slideTo, height, heroH, stopTrailer, layoutNow, pump, rowH],
  );

  // ---- NATIVE_HERO: the native column's targets ------------------------------
  // Home's own numbers (toRow's restOffset for every measured shelf), committed
  // as a prop whenever a layout changes them.
  const syncTargets = useCallback(() => {
    columnApi.current?.setTargets(columnTargets(rowY.current, colH.current, height, spacing.pageY));
  }, [height]);
  // (also when `height` itself changes, and once the column has registered)
  useEffect(() => {
    if (NATIVE_HERO) syncTargets();
  }, [syncTargets]);
  // QA traces (tools/tv-bench/tv-pixel-diff/PROTOCOL.md §4): `[anim] … hero.ty / hero.atTop /
  // hero.art / hero.swap` while the receiver has tracing on. With NATIVE_HERO the first three
  // come from the native views (same ids); the lockup's `swap` is JS in both.
  useTraces(
    () =>
      NATIVE_HERO
        ? [traceValue('hero.swap', swap)]
        : [
            traceValue('hero.ty', ty.value),
            traceValue('hero.atTop', atTop),
            traceDerived('hero.art', ty.value, v => artFadeAt(v, heroH)),
            traceValue('hero.swap', swap),
          ],
    [ty, atTop, swap, heroH],
  );

  // Continue Watching's ✕ — drawn on the focused card, removed by LONG-PRESS OK
  // (P12/P20). The card is dropped locally as well as on the server, because the
  // site does the same (`components.js:187-191`: `node.remove()` then the call).
  //
  // An "up next" card takes a DIFFERENT call: its id is the next episode's, but
  // the progress row that spawns it lives under the previous one — so
  // clearProgress on it deleted nothing and the card returned on every visit.
  const removeFromContinue = useCallback(
    (item: HeroItem) => {
      if (!item.id) return;
      let at = -1; // where it stood, for putting it back
      // ...and from the newest answer, or the next merge would bring it back
      const fr = freshRef.current;
      if (fr) {
        freshRef.current = {
          ...fr,
          rows: fr.rows.map(r => (r.id !== 'continue' ? r : {...r, items: r.items.filter(i => i.id !== item.id)})),
        };
      }
      setData(d =>
        d
          ? {
              ...d,
              rows: d.rows.map(r => {
                if (r.id !== 'continue') return r;
                at = r.items.findIndex(i => i.id === item.id);
                return {...r, items: r.items.filter(i => i.id !== item.id)};
              }),
            }
          : d,
      );
      // Said, and undone when the server did not take it (the site's card
      // does both; here the failure was swallowed and the card came back on
      // the next visit with no word why).
      const done = () => {
        showToast('Removed from Continue Watching', '✓');
        // the launcher's Watch Next and Aurora row lose it too (they were
        // written only when Home next read the rows), and Home reads again
        lastFetch.current = 0;
        api
          .home(profileId)
          .then(h => syncHomeScreen(h.rows, profileId))
          .catch(() => {});
      };
      const back = () => {
        showToast("Couldn't remove it — it is back in Continue Watching", '⚠');
        // (…and in the newest answer, or the next merge takes it out again)
        const cur = freshRef.current;
        if (cur) {
          freshRef.current = {
            ...cur,
            rows: cur.rows.map(r =>
              r.id !== 'continue' || r.items.some(i => i.id === item.id)
                ? r
                : {...r, items: [...r.items.slice(0, Math.max(0, at)), item, ...r.items.slice(Math.max(0, at))]},
            ),
          };
        }
        setData(d =>
          d
            ? {
                ...d,
                rows: d.rows.map(r => {
                  if (r.id !== 'continue' || r.items.some(i => i.id === item.id)) return r;
                  const items = r.items.slice();
                  items.splice(at >= 0 ? Math.min(at, items.length) : 0, 0, item);
                  return {...r, items};
                }),
              }
            : d,
        );
      };
      if (item.upNext && item.showId) {
        api.dismissUpNext(profileId, item.showId, item.id).then(done, back);
      } else {
        api.clearProgress(profileId, item.id).then(done, back);
      }
    },
    [profileId],
  );

  // The rows have drawn once: now the shelves the first commit left out (see
  // `reach`). A frame later, and as a transition, so it never sits in front of
  // the first picture or a keypress.
  const hasRows = (data?.rows?.length || 0) > 0;
  const rowCount = data?.rows?.length || 0;
  useEffect(() => {
    if (!hasRows) return;
    // only when there ARE more shelves to mount — otherwise the column never
    // grows and there is nothing to settle
    settling.current = rowCount > 2 && reach < 3;
    const raf = requestAnimationFrame(() => defer(() => setReach(r => (r < 3 ? 3 : r))));
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasRows]);

  // ONE function for every shelf (Row hands its index back). This used to be
  // an arrow written inside renderRow — a new function per row on every Home
  // render, so React.memo(Row) and, through Row's focusCard, React.memo(Card)
  // never held: the hero rotating, a new shelf being reached, a party list
  // arriving each re-rendered every mounted card (the storm motion.ts's
  // useSlide note describes, re-opened).
  //
  // The shelves BELOW: `reach` keeps three of them mounted under the focused
  // one, with their first cards and those cards' pictures already asked for —
  // a step down lands on a shelf that is there. What is not there yet is the
  // shelf after those; while the remote rests its first cards' pictures (the
  // ones that will show when it mounts) are fetched ahead (artPrefetch.ts).
  // Shelves above stay mounted, so going up needs nothing.
  //
  // With the vertical window on (homeWindow.ts) there are also shelves that
  // WERE mounted and are spacers now, above and below. The ones next to the
  // window are the next to be mounted again, so at rest their cards' pictures
  // — the cards each will come back with (its ShelfMemory) — are asked for
  // again: still decoded, nothing happens; let go by the memory cache, they
  // are decoded again before the shelf is.
  useEffect(
    () => () => {
      artForget('shelves');
      artForget('shelves-back');
    },
    [],
  );
  // ---- fresh data, merged in (homeMerge.ts) ---------------------------------
  // Where focus was last on each shelf (by row id) and on which title: what
  // the viewer can see is derived from these and from the column's offset.
  const lastCard = useRef(new Map<string, number>()).current;
  const focusKey = useRef<string | null>(null);
  const lookNow = useCallback(
    (): Look =>
      lookOf({
        rows: dataRef.current?.rows || [],
        layout: layoutNow(),
        rest: Math.max(0, -tyTarget.current),
        lastCard,
        focusRow: curRow.current,
        focusKey: focusKey.current,
        geomOf: id => shelfGeom(id === 'continue', width),
        heroH,
        heroCount: dataRef.current?.hero?.length || 0,
        heroIdx: heroIdxRef.current,
      }),
    [layoutNow, width, heroH, lastCard],
  );
  const idleOff = useRef<(() => void) | null>(null);
  const viewOff = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      idleOff.current?.();
      viewOff.current?.();
    },
    [],
  );
  const applyFresh = useCallback(
    (mode: Mode) => {
      const h = freshRef.current;
      const prev = dataRef.current;
      if (!h || !prev) return;
      const look = lookNow();
      const r = mergeHome(prev, h, locksFor(mode, look, prev.rows));
      pendingRef.current = r.pending;
      const next = r.home || h;
      if (next !== prev) {
        // (adb logcat -s ReactNativeJS | grep "\[home\] fresh") moved = cards on screen that
        // changed place or title: 0 in "quiet", always
        console.log(`[home] fresh ${mode}: moved=${visibleMoves(prev, next, look)} pending=${r.pending ? 'yes' : 'no'} held=${r.held}`);
        dataRef.current = next;
        setData(next);
        if (next.hero !== prev.hero && next.hero.length && r.heroIndex !== heroIdxRef.current % Math.max(1, prev.hero.length)) {
          heroIdxRef.current = r.heroIndex;
          setHeroIdx(r.heroIndex);
        }
      }
      // "idle" counts from the last press (settle.ts), not from the server's
      // last answer: a new answer does not put it off
      if (!r.pending) {
        idleOff.current?.();
        idleOff.current = null;
      } else if (liveRef.current && !idleOff.current) {
        idleOff.current = whenSettled(() => {
          idleOff.current = null;
          if (liveRef.current && pendingRef.current) applyFresh('idle');
        }, IDLE_APPLY_MS);
      }
    },
    [lookNow],
  );
  // The view settled somewhere new: shelves that left the screen catch up.
  viewMovedRef.current = () => {
    if (!pendingRef.current || viewOff.current) return;
    viewOff.current = whenSettled(() => {
      viewOff.current = null;
      if (liveRef.current && pendingRef.current) applyFresh('quiet');
    }, VIEW_SETTLE_MS);
  };
  // The keeper of the box's copy: the newest answer's text, a few seconds
  // after it came (never in the launch's busiest moment).
  const savedText = useRef<string | null>(null);
  takeFreshRef.current = (h: HomeData) => {
    freshRef.current = h;
    const aud = audienceOf(profileId) || null;
    const prev = dataRef.current;
    const firstFresh = !savedText.current;
    if (!prev || (shownAud.current && aud && aud !== shownAud.current)) {
      // nothing on screen yet — or what is on screen was filtered for someone
      // else (a profile made a kids one, or its age changed, since the box
      // kept its copy): the answer as it is, at once
      if (prev) console.log(`[home] shown for ${shownAud.current}, answered for ${aud}: taken whole`);
      pendingRef.current = false;
      dataRef.current = h;
      setData(h);
    } else {
      applyFresh('quiet');
    }
    shownAud.current = aud;
    if (firstFresh) markLaunch('fresh', `merged=${prev ? 'yes' : 'no'} pending=${pendingRef.current ? 'yes' : 'no'}`);
    const text = keptHomeText(profileId, h);
    const server = getBaseUrl();
    if (text && server && text !== savedText.current) {
      savedText.current = text;
      const rec = {v: 1 as const, at: Date.now(), server, profileId, audience: aud || 'all', chars: text.length, text};
      setTimeout(() => saveSnapshot(rec), 4000);
    }
  };
  // Not looked at (another screen over Home, the app in the background):
  // the new answer goes in, but for the shelves above the viewport and the
  // focused one ("away").
  useEffect(() => {
    if (!live && pendingRef.current) applyFresh('away');
  }, [live, applyFresh]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', st => {
      if (st !== 'active' && pendingRef.current) applyFresh('away');
      if (st === 'active') {
        // Back in front (cw-fix, 2026-11-19): somebody may have watched on
        // the phone or the website meanwhile — Continue Watching is read
        // again (it waited for the next time Home came back on screen).
        lastFetch.current = 0;
        if (liveRef.current) setLibTick(n => n + 1);
      } else if (st === 'background') {
        // Left with the remote's Home button, the player's last save on its
        // way: the launcher's Watch Next and Aurora row follow now, not at
        // the background job's next run hours later (the read waits for that
        // save — api.ts readHome).
        api
          .home(profileId)
          .then(h => syncHomeScreen(h.rows, profileId))
          .catch(() => {});
      }
    });
    return () => sub.remove();
  }, [applyFresh, profileId]);
  // The box's copy had not been read yet when Home mounted: drawn when it
  // arrives, unless the server was faster.
  useEffect(() => {
    if (dataRef.current) return;
    let on = true;
    whenSnapshot(profileId).then(got => {
      if (!on || dataRef.current) return;
      const snap = snapshotFor(profileId, got);
      if (!snap) return;
      first.current = snap;
      shownAud.current = snap.audience;
      dataRef.current = snap.home;
      setData(snap.home);
    });
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The launch's marks: the first frame with shelves, and from what.
  useEffect(() => {
    if (!data) return;
    const snap = first.current;
    markLaunch('paint', snap && data === snap.home ? `src=snapshot age=${Math.round((Date.now() - snap.at) / 60000)}min` : 'src=network');
  }, [data]);

  const onRowItemFocus = useCallback(
    (it: HeroItem, rowIndex: number) => {
      {
        // where focus is, for the merge's view (lookNow)
        const r = rowsRef.current[rowIndex];
        const key = itemKey(it);
        const at = r ? r.items.findIndex(x => itemKey(x) === key) : -1;
        if (r && at >= 0) lastCard.set(r.id, at);
        focusKey.current = key;
      }
      toRow(rowIndex);
      viewMovedRef.current();
      if (!it.cta) warmItem(it); // ([household] the Show all tile is not a title)
      artIdle('shelves', () => {
        const out = [];
        // (rows up to rowIndex + 3 are mounted — toRow's reach; with the
        // window on, up to the window's last shelf)
        const first = HOME_WINDOW ? Math.max(winShown.current.to, reachShown.current) + 1 : rowIndex + 4;
        for (const r of rowsRef.current.slice(first, first + artLimits().shelves)) {
          const wide = r.id === 'continue';
          const w = restWindow(r.items.length, shelfGeom(wide, width));
          for (const item of r.items.slice(w.from, w.to)) out.push(prefetchable(item, {wide, frame: wide}));
        }
        return out;
      });
      if (!HOME_WINDOW) return;
      artIdle(
        'shelves-back',
        () => {
          const out: ReturnType<typeof prefetchable>[] = [];
          const rows = rowsRef.current;
          const {from, to} = winShown.current;
          const add = (r: HomeRow | undefined) => {
            if (!r || !r.items.length || !rowH.has(r.id)) return;
            const wide = r.id === 'continue';
            const g = shelfGeom(wide, width);
            const mem = shelfStore.get(r.id);
            const w = mem
              ? rowWindow(Math.max(0, Math.min(mem.f, r.items.length - 1)), mem.dir, r.items.length, g)
              : restWindow(r.items.length, g);
            for (const item of r.items.slice(w.from, w.to)) out.push(prefetchable(item, {wide, frame: wide}));
          };
          for (let k = 1; k <= artLimits().shelves; k++) {
            add(rows[to + k]);
            add(rows[from - k]);
          }
          return out;
        },
        true,
      );
    },
    [toRow, width, rowH, shelfStore],
  );

  const renderRow = useCallback(
    (r: HomeRow, i: number) => {
      // A SPACER stands in for a shelf outside the window: the same wrapper
      // (same key, so its place in the column and its rowY are untouched),
      // with the height the shelf was measured at and nothing inside. Only a
      // shelf that HAS been measured — one that has not stays mounted — and
      // never an empty one (Row draws nothing for it; its height is 0).
      const h = spacerHeight(HOME_WINDOW, i, win, r.items.length, rowH.get(r.id));
      const spacer = h != null;
      return (
        <View
          key={r.id}
          style={spacer ? {height: h} : undefined}
          // (NATIVE_HERO: the marker the native column reads, on a view that must exist)
          nativeID={NATIVE_HERO ? colRowId(i) : undefined}
          collapsable={NATIVE_HERO ? false : undefined}
          onLayout={e => {
            rowY.current[i] = e.nativeEvent.layout.y;
            if (i === 0) {
              homeUsable(); // [analytics] "Home is usable": the first row is laid out
              markLaunch('usable');
            }
            if (!spacer) rowH.set(r.id, e.nativeEvent.layout.height);
            if (NATIVE_HERO) syncTargets();
          }}>
          {spacer ? null : (
            <Row
              title={r.title}
              // [household] + the Show all tile when there are more than the row holds (cached per items array)
              items={r.id === 'household' ? withShowAll(r.items, r.more) : r.items}
              caption={r.id === 'household'}
              onSelect={r.id === 'continue' ? playContinue : r.id === 'household' ? openHousehold : openDetail}
              onItemFocus={onRowItemFocus}
              rowIndex={i}
              showKind
              wide={r.id === 'continue'}
              onRemove={r.id === 'continue' ? removeFromContinue : undefined}
              holdsFocus={r.id === 'continue' ? rowHoldsFocus : undefined}
              store={HOME_WINDOW ? shelfStore : undefined}
              storeKey={r.id}
            />
          )}
        </View>
      );
    },
    [openDetail, openHousehold, playContinue, onRowItemFocus, removeFromContinue, rowHoldsFocus, win, rowH, shelfStore, syncTargets],
  );

  if (!data && !error) {
    // Loading. A skeleton is not focusable (§6.1), so the screen still renders one
    // real target or the remote is dead however long the server takes — and it is
    // this screen's registered focus fallback.
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.text} size="large" />
        <Btn uiId="home.switchprofile" ref={escape} label="Switch profile" hasTVPreferredFocus edgeLeft onPress={switchProfile} />
        <NavRail active="home" />
      </View>
    );
  }
  if (error) {
    // §6.3's ErrorState: the server's own message, and a Retry that holds focus.
    return (
      <View style={styles.center}>
        <ErrorState
          message="Could not load home."
          detail={error}
          onAction={() => {
            setError('');
            setReload(n => n + 1);
          }}
        />
        <NavRail active="home" />
      </View>
    );
  }

  // A server that answered but had NOTHING to show (empty library, discover
  // cache still warming after a restart, fresh profile) used to render a screen
  // with zero focusable elements — and on Android TV key events only reach JS
  // through the focused view, so the remote was completely dead at the stack
  // root. Give that state a real message and a focusable Retry.
  if (data && heroes.length === 0 && (data.rows?.length ?? 0) === 0) {
    return (
      <View style={styles.center}>
        <EmptyHome
          glyph={emptyLine.kids ? '🎬' : undefined}
          message={emptyLine.message}
          detail={emptyLine.detail}
          actionLabel="Try again"
          onAction={() => {
            setData(null);
            setReload(n => n + 1);
          }}
        />
        <NavRail active="home" />
      </View>
    );
  }

  const hero = heroes[heroIdx % Math.max(1, heroes.length)] || null;
  const artRaw = hero?.backdrop || hero?.cover || null;
  const art = artRaw ? heroLayers(artRaw, width) : null;
  // The scrolled layer exists only for the pick it was mounted for: once the
  // billboard has rotated past it (up at the top, where it is invisible) it is
  // dropped rather than left holding a stale picture, and it is mounted again
  // for the new pick when focus next leaves the hero.
  const n = Math.max(1, heroes.length);
  const scrolledArt = scrolledIdx >= 0 && scrolledIdx % n === heroIdx % n ? art : null;
  const isEpisode = !!hero?.showId && hero?.type !== 'show';
  // The score is drawn apart from the rest of the line: a gold star (the
  // title page's gold) and a silver number.
  const score = hero?.rating ? String(hero.rating) : '';
  const facts = [
    hero?.year ? String(hero.year) : null,
    isEpisode ? `S${hero!.season} E${hero!.episode}` : null,
    hero?.genres?.length ? hero.genres.slice(0, 3).join(' · ') : null,
  ]
    .filter(Boolean)
    // one separator all along the line, as the site's `.hero-meta` and the title
    // page write it: with a wide one between the parts and a narrow one between
    // the genres, "2026   ·   Comedy · Romance" read as uneven (Mi TV, 2026-11-10)
    .join(' · ');

  // The trailer layer: the same element over the JS art or the native one.
  const trailerLayer = trailer ? (
    <Animated.View
      style={[styles.trailerLayer, {opacity: HERO_TRAILER_COVER ? holeOpacity : trailerFade}]}
      pointerEvents="none">
      <TrailerFrame
        key={trailer.key}
        trailer={trailer.t}
        muted
        hero
        handle={trailerHandle}
        onState={onTrailerState}
        // 16:9 at 15% over the window: the trailer's own letterbox
        // and burnt-in edges sit outside the frame (the site does the
        // same).
        style={{
          position: 'absolute',
          width: Math.round(width * 1.15),
          height: Math.round((width * 1.15 * 9) / 16),
          left: -Math.round(width * 0.075),
          top: Math.round((height - (width * 1.15 * 9) / 16) / 2),
        }}
      />
    </Animated.View>
  ) : null;

  return (
    <View style={styles.root}>
      {/* The artwork is a FIXED layer behind the column that FADES with the
          scroll (elia, 2026-10-07: "under the hero on home it gets cut and it's
          noticeable"). Scrolling WITH the column left a seam where the layer
          ended — the veil's baked colour met the live ambient under the rows,
          a horizon line a third of the way down the screen once the hero had
          scrolled off. Fixed and fading, the art is gone by the time the
          shelves reach the undissolved part of it (the §1.5 objection), and the
          rows always sit on the real background: nothing to meet, no edge. */}
      <Animated.View
        style={[
          styles.artFade,
          // (NATIVE_HERO: the native art fades with the column by itself)
          {opacity: NATIVE_HERO ? 1 : artFadeOpacity},
        ]}
        pointerEvents="none">
      {art && NATIVE_HERO ? (
        <NativeHeroArt art={art} scrolledArt={scrolledArt} h={height} heroH={heroH} link={columnLink}>
          {trailerLayer}
        </NativeHeroArt>
      ) : art ? (
        <HeroArt art={art} scrolledArt={scrolledArt} atTop={atTop} h={height} cover={HERO_TRAILER_COVER && trailer ? coverOpacity : null}>
          {trailerLayer}
        </HeroArt>
      ) : null}
      </Animated.View>
      <Column
        style={[styles.column, NATIVE_HERO ? null : {transform: [{translateY: ty.value}]}]}
        {...(NATIVE_HERO ? {link: columnLink, api: columnApi, onReady: syncTargets} : null)}
        onLayout={(e: {nativeEvent: {layout: {height: number}}}) => {
          const h = e.nativeEvent.layout.height;
          const grew = h > colH.current;
          colH.current = h;
          if (NATIVE_HERO) syncTargets();
          // The column has just reached its usual first height (see `reach`):
          // a shelf focused while it was short is sent to where it belongs.
          if (settling.current && grew && reach >= 3) {
            settling.current = false;
            if (curRow.current >= 0) toRow(curRow.current);
          }
        }}
        pointerEvents="box-none">
        {/* No hero but real rows (a server mid-warmup can emit that): the Play
            button — this screen's focus fallback — never mounts, so give the
            fallback a home. Without one, a focused card unmounting (long-press
            ✕) had nowhere to rescue focus to, at the stack root. */}
        {!hero ? (
          <View style={styles.noHeroBar}>
            <Btn uiId="home.retry"
              ref={escape}
              small
              label="Refresh"
              edgeLeft
              onPress={() => {
                setData(null);
                setReload(n => n + 1);
              }}
            />
          </View>
        ) : null}
        {/* `.hero` — 76vh, its lockup bottom-anchored with the 56px→28dp gap
            under it (screens.css:2-7). It is INSIDE the column, so it scrolls
            away with the page exactly as the site's does. */}
        {hero ? (
          <View
            style={[styles.hero, {height: heroH, paddingBottom: heroPadBottom}]}
            // (NATIVE_HERO: the marker the native column reads, on a view that must exist)
            nativeID={NATIVE_HERO ? COL_TOP_ID : undefined}
            collapsable={NATIVE_HERO ? false : undefined}>
            {/* `.hero-inner` — the info column and the poster, bottom-aligned
                with a 48px→24dp gap between them (screens.css:138-142). */}
            <Animated.View
              style={[
                styles.heroInner,
                {
                  opacity: swap,
                  transform: [
                    {translateX: swapX},
                  ],
                },
              ]}>
            {/* The words keep the site's 46 % column; the keys get a wider one (5.9.13: with
                a trailer's Unmute, the Wrapped key wrapped to a second line that RIGHT never reached). */}
            <View style={[styles.info, {maxWidth: Math.round(width * 0.72)}]}>
            <View style={{maxWidth: Math.round(width * 0.46)}}>
            <HeroWords>
            <Text
              style={[
                styles.kicker,
                {color: hero.type === 'show' ? colors.kindSeries : colors.kindFilm},
              ]}>
              {hero.type === 'show' ? 'SERIES' : 'FILM'}
            </Text>
            <Text style={[styles.title, {fontSize: heroTitle}]} numberOfLines={2}>
              {isEpisode ? hero.showTitle || hero.title : hero.title}
            </Text>
            {score || facts ? (
              <Text style={styles.facts}>
                {score ? <Text style={styles.star}>{'★ '}</Text> : null}
                {score ? <Text style={styles.score}>{score}</Text> : null}
                {score && facts ? ' · ' : null}
                {facts}
              </Text>
            ) : null}
            {/* `.hero-synopsis` — three lines, clamped (screens.css:261-270). */}
            {hero.synopsis ? (
              <Text
                style={[styles.synopsis, {maxWidth: Math.round(width * 0.42)}]}
                numberOfLines={2}>
                {hero.synopsis}
              </Text>
            ) : null}
            </HeroWords>
            </View>
            <View style={styles.actions}>
              <Btn uiId="home.hero.play"
                primary
                ref={escape}
                // A stream is a slow start the viewer may not want: the warning
                // sign says so before the press (elia, 2026-10-06).
                icon="play"
                label={hero.source === 'stream' ? 'Stream' : 'Play'}
                hasTVPreferredFocus
                // Not edgeLeft: LEFT here is "previous slide"; UP opens the rail.
                onFocusChange={onHeroBtn(0)}
                onPress={() => {
                  holdUntil.current = Date.now() + 15000;
                  heroPlay(hero);
                }}
              />
              <Btn uiId="home.hero.details"
                icon="info"
                label="Details"
                onFocusChange={onHeroBtn(1)}
                onPress={() => openDetail(hero)}
              />
              {/* ONE height along the row (it mixed 46 and 39dp: Play and Details
                  beside a smaller Mute and Wrapped). Only when a watch party is
                  on offer do the extras take the small size, all of them — two
                  "Join …'s party" keys at full size would run into the dots. */}
              {trailerOn ? (
                <Btn uiId="home.hero.mute"
                  small={parties.length > 0}
                  glyph={unmuted ? '🔊' : '🔇'}
                  label={unmuted ? 'Mute' : 'Unmute'}
                  onFocusChange={onHeroBtn(2)}
                  onPress={toggleMute}
                />
              ) : null}
              {parties.slice(0, 2).map((p, i) => (
                <Btn uiId="home.hero.party"
                  key={p.code}
                  small
                  glyph="👥"
                  label={`Join ${p.host}'s party`}
                  onFocusChange={onHeroBtn(2 + (trailerOn ? 1 : 0) + i)}
                  onPress={() => joinParty(p)}
                />
              ))}
              {wrappedKey ? (
                <Btn uiId="home.wrapped"
                  small={parties.length > 0}
                  leading={<Star size={16} color="#ffd166" />}
                  label={WRAPPED_SHORTCUT.key}
                  onFocusChange={onHeroBtn(2 + (trailerOn ? 1 : 0) + Math.min(2, parties.length))}
                  onPress={() => navigation.push('Wrapped')}
                />
              ) : null}
            </View>
            {parties.length ? (
              <Text style={styles.partyNote} numberOfLines={1}>
                {parties.slice(0, 2).map(p => `${p.host} is watching ${p.title} · ${p.members} in · code ${p.code}`).join('   ·   ')}
              </Text>
            ) : null}
            </View>
            {/* No poster beside the lockup any more (elia, 2026-10-06): the
                backdrop IS the picture, and the card competed with it. */}
            </Animated.View>
            {/* `.hero-dots` (screens.css:221-248). DRAWN, not focusable — the
                site's are <button>s because a mouse needs a target; on a D-pad
                they would be extra stops in the hero band for something the
                rotation already does. Same call as the card's ✕ (P12). */}
            {heroes.length > 1 ? (
              <View style={[styles.dots, {bottom: heroPadBottom + 20}]} pointerEvents="none">
                {heroes.map((h, i) => (
                  <View
                    key={h.id || h.imdbId || String(i)}
                    style={[styles.dot, i === heroIdx % heroes.length && styles.dotOn]}
                  />
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        {(data!.rows || []).slice(0, reach + 1).map(renderRow)}
        <View style={{height: safeBottom}} />
      </Column>

      <NavRail active="home" />

      {update ? (
        <View style={styles.updateChip} pointerEvents="none">
          <Text style={styles.updateText}>{`Update ${update.version}`}</Text>
        </View>
      ) : null}
    </View>
  );
}

// The empty Home: on a kids profile a calm "nothing for this age" (the site's 🎬 page,
// screens/home.js), otherwise the warning it always was.
const EmptyHome = ({glyph, message, detail, actionLabel, onAction}: {glyph?: string; message: string; detail: string; actionLabel: string; onAction: () => void}) =>
  glyph ? (
    <Empty glyph={glyph} message={message} detail={detail} actionLabel={actionLabel} onAction={onAction} />
  ) : (
    <ErrorState message={message} detail={detail} actionLabel={actionLabel} onAction={onAction} />
  );

// render switch `herotext` (docs/qa/native-deep/DEVICE-PLAN.md §herotext): the billboard's
// words in ONE native container that holds a hardware layer while it is drawn whole
// (AuroraTextLayerView.kt), so their blurred text shadows are rendered once instead of on
// every frame. A plain column: the four Texts keep their own margins and stretch as they
// did inside `info`, so Yoga places every one of them where it placed them before. Off —
// the default — there is no wrapper at all.
// HERO_SHADOW_ROOM: room around the words for their shadows (the title's: radius 16,
// offset 2) — as padding with an equal negative margin, so every Text stays exactly where
// Yoga put it, while the native container (and its layer) reaches as far as the shadows do.
// Each word style is overflow 'visible' (RN's Text defaults to 'hidden', a clip at its box),
// and AuroraTextLayerView.kt widens each TextView's own clip by the same amount (SHADOW_ROOM_DP);
// without both, the shadow was cut at the edges of the text box — a faint rectangle behind
// the title, plain on a scaled canvas (Mi TV, 2026-10-18).
const HERO_SHADOW_ROOM = 20;
const HeroWords: React.FC<{children?: React.ReactNode}> = fixOn.herotext
  ? ({children}) => (
      <AuroraTextLayer collapsable={false} style={heroWordsRoom}>
        {children}
      </AuroraTextLayer>
    )
  : ({children}) => <>{children}</>;
const heroWordsRoom = {padding: HERO_SHADOW_ROOM, margin: -HERO_SHADOW_ROOM};

const styles = StyleSheet.create({
  // No backgroundColor: android:windowBackground already paints it, and painting
  // it again cost a second full-screen fill on every frame.
  root: {flex: 1},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg},

  // ---- artwork, a FIXED layer behind the column ----------------------------
  // Rider 1 of the safe area: artwork paints to the physical edge; only text and
  // focus rings respect the inset.
  // Full WINDOW height at the top of the column, not the hero box's — the veil
  // is baked against the window (tools/gen_ambient.py), so shrinking this would
  // compress the dissolve away from the stops it was baked at.
  artLayer: {position: 'absolute', top: 0, left: 0, right: 0},
  artFade: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0},
  art: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%'},
  // `brightness()` as the scrim it implies. NOT --bg: painting the page colour
  // over the art is what screens.css:13-20 rejects.
  artDim: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#000000'},
  // hero-side (72% wide) + ambient-veil (full), baked into one full-window layer
  artScrim: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%'},

  // ---- the column ---------------------------------------------------------
  column: {position: 'absolute', top: 0, left: 0, right: 0},
  // The artwork stays full-bleed under the rail; only the type moves right.
  hero: {justifyContent: 'flex-end', paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX},
  // `.hero-inner { display:flex; align-items:flex-end; gap:48px }` → 24dp.
  heroInner: {flexDirection: 'row', alignItems: 'flex-end', gap: 24},
  // `.hero-info { flex: 1; max-width: 640px }`.
  info: {flex: 1},
  heroPoster: {borderRadius: radius.l, boxShadow: '0 30px 80px -45px rgba(0,0,0,0.65)'},
  // `.hero-synopsis` — 0.98rem = 15.7 → the 16dp reading tier, line-height 1.55.
  // Brighter than --text-dim: over artwork the dim grey was hard to read
  // (elia). Near-white at 0.88 with the shadow doing the lifting.
  synopsis: {
    color: 'rgba(243,244,248,0.88)',
    fontSize: 15,
    lineHeight: 22,
    marginTop: 8,
    marginBottom: 13,
    textShadowColor: 'rgba(0,0,0,0.9)',
    textShadowOffset: {width: 0, height: 1},
    textShadowRadius: 8,
    overflow: 'visible', // RN's Text clips to its box by default: the shadow was cut (HERO_SHADOW_ROOM)
  },
  // `.hero-kind` — the smallest element in the lockup, and it answers "what am I
  // looking at" before you have read a word of the name.
  kicker: {
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 2,
    marginBottom: 4,
    textShadowColor: 'rgba(0,0,0,0.9)',
    textShadowOffset: {width: 0, height: 1},
    textShadowRadius: 6,
    overflow: 'visible', // RN's Text clips to its box by default: the shadow was cut (HERO_SHADOW_ROOM)
  },
  title: {
    color: colors.text,
    fontWeight: '900',
    letterSpacing: -1.4,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: {width: 0, height: 2},
    textShadowRadius: 16,
    overflow: 'visible', // RN's Text clips to its box by default: the shadow was cut (HERO_SHADOW_ROOM)
  },
  facts: {
    color: colors.textDim,
    fontSize: fontSize.small,
    fontWeight: '700',
    marginTop: 6,
    textShadowColor: 'rgba(0,0,0,0.9)',
    textShadowOffset: {width: 0, height: 1},
    textShadowRadius: 8,
    overflow: 'visible', // RN's Text clips to its box by default: the shadow was cut (HERO_SHADOW_ROOM)
  },
  // the title page's gold star; the number beside it in a light silver
  star: {color: colors.star},
  score: {color: '#C9CED6', fontWeight: '800'},
  actions: {flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm + 4, flexWrap: 'wrap', alignItems: 'center'},
  partyNote: {color: colors.textDim, fontSize: fontSize.small, fontWeight: '600', marginTop: 8},
  trailerLayer: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#000'},

  // right: --page-x, bottom: 22px → 11dp (page rhythm, ×0.505). The 8dp dot is a
  // graphic at ×1.0; the site's 7px button padding becomes the gap that keeps
  // them apart.
  // glass.css `.hero-dots`: 7dp dots at 0.36, the current one a 22-wide lit
  // pill, sitting on the action buttons' row at the page's right edge.
  dots: {position: 'absolute', right: spacing.pageX, flexDirection: 'row', alignItems: 'center', gap: 5},
  dot: {width: 7, height: 7, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.36)'},
  dotOn: {width: 22, backgroundColor: '#ffffff', boxShadow: '0 0 10px rgba(255,255,255,0.5)'},

  noHeroBar: {paddingTop: 27, paddingLeft: spacing.contentLeft, flexDirection: 'row'},
  updateChip: {
    position: 'absolute',
    top: 25,
    right: spacing.pageX,
    backgroundColor: colors.accentStrong,
    borderRadius: radius.pill,
    paddingVertical: 6,
    paddingHorizontal: 16,
  },
  updateText: {color: colors.white, fontSize: fontSize.small, fontWeight: '800'},
});
