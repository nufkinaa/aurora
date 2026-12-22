// The left nav rail, on every screen but the profile gate.
//
// It owns its own axis: LEFT from the leftmost thing on the page opens it, RIGHT
// or Back closes it, and UP/DOWN never mean anything but "move a row".
//   collapsed: a passive strip, the mark and one dot per section. Nothing in it
//     is focusable.
//   open: the words, drawn OVER the page. It never reflows content, which would
//     move the focused item out from under its ring.
//
// The LEFT gesture is bound here, once. Screens only mark their leftmost
// focusables with `edgeLeft`; focus.ts turns that into the one fact read here.
//
// The drawing and the slide are native (AuroraRailPanelView.kt, mounted twice:
// the strip and the panel), driven by this component's `open` / `closing`. The
// keys, the traps, focus capture and restore, and the items are this file's.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  BackHandler,
  TVFocusGuideView,
} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import Focusable from './Focusable';
import Icon, {IconName} from './Icon';
import {useApp} from '../AppContext';
import {imgSrc} from '../api';
import {atLeftEdge, captureFocus, clearRailOpener, focusJustMoved, noteOwnFocusMove, noteRail, pressMovedFocus, setRailOpener, useTVKeys} from '../focus';
import {goSection, useMe, useNewUnseen, NAV_SECTIONS, NavSection} from '../navSection';
import {isLite} from '../perfTier';
import AuroraRailPanel, {SlideEndEvent} from '../specs/AuroraRailPanelNativeComponent';
import theme from '../theme';

const {colors, nav, spacing} = theme;

// `.nav-logo .logo-mark` — a conic gradient, so it is baked (tools/gen_logo.py).
// Two files per density (@1x-@4x), each rendered at exactly the pixels the
// rail draws - 28dp closed, 36dp open - so the TV never rescales the mark.
const LOGO = require('../assets/logo-mark.png');
const LOGO_OPEN = require('../assets/logo-mark-open.png');

// Vertical safe inset, 5% of a 540dp panel (PINS P2). Both states use it, so the
// mark sits at the same y whether the rail is open or shut.
const PAD_Y = 27;
// `.nav-item` 0.95rem = 15.2px, reading tier x1.0 (components.css:53).
const ITEM_TEXT = 15;

type Item = {key: NavSection | 'profile'; label: string; icon?: IconName; iconSize?: number; withLabel?: boolean};

// One flat traversal order, so UP/DOWN and the wrap at both ends have a single
// list to index into. `.nav-spacer` is a <span> with no focusable class
// (index.html:65), so nothing sits between Games and the gear.
//
// The gear carries its word in the open panel, "Settings", in the same type as
// every other row — it used to be the only foot item drawn as a bare glyph
// (Mi TV, 2026-10-09).
//
// Search carries its word too (2026-12-11): it was the one row drawn as a bare
// magnifier — at rest a glyph among words, focused an empty white pill. Every
// row of the open panel now reads as a word; the two with a glyph keep it.
const ITEMS: Item[] = [
  ...NAV_SECTIONS.map(s =>
    s.key === 'settings'
      ? {key: s.key, label: 'Settings', icon: s.icon, iconSize: s.iconSize, withLabel: true}
      : {key: s.key, label: s.label, icon: s.icon, iconSize: s.iconSize, withLabel: !!s.icon},
  ),
  {key: 'profile', label: 'Profile'},
];
const FOOT_FROM = NAV_SECTIONS.findIndex(s => s.foot);

type NodeRef = {requestTVFocus?: () => void} | null;

// One link per mounted rail, shared by its strip and its panel.
let railLinks = 0;

export default function NavRail({
  active,
  disabled,
}: {
  active: NavSection;
  // A modal owns the screen. useTVEventHandler is GLOBAL — every mounted handler
  // hears every key — so without this the rail opened on a LEFT press from
  // inside a panel that was supposed to have focus trapped, and then took focus
  // itself. §5.8(a): while a modal is up, the rail is unreachable by design.
  disabled?: boolean;
}) {
  const navigation = useNavigation();
  const {profileId, switchProfile} = useApp();
  const me = useMe(profileId);
  const newUnseen = useNewUnseen();

  const [open, setOpen] = useState(false);
  // True while the panel is sliding OUT. It used to vanish in one frame —
  // "like a glitch" (elia) — because a departing panel still held the nav's
  // focusables and Android could focus-search into one mid-exit and strand
  // focus. The fix is not to skip the animation but to make the rows
  // unfocusable for the ride (Focusable.focusDisabled) and hand focus back
  // to the page BEFORE the slide starts.
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const link = useRef(`rail-${++railLinks}`).current;
  // Who had focus before the rail took it, so closing can give it straight back.
  const restore = useRef<(() => void) | null>(null);
  // The panel's focusables, for the wrap at either end.
  const items = useRef<NodeRef[]>([]);
  const at = useRef(0);
  // Switching profile SIGNS THE TV OUT (the unlock token is dropped, and every
  // profile needs its password typed on a remote to get back in) — too costly
  // for a single stray OK on the pill at the bottom of the rail, which sits one
  // wrap-around press from the top item. First press arms ("Press again"),
  // second press within the window switches. Anything else disarms.
  const [confirmSwitch, setConfirmSwitch] = useState(false);
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disarmSwitch = useCallback(() => {
    if (confirmTimer.current) clearTimeout(confirmTimer.current);
    confirmTimer.current = null;
    setConfirmSwitch(false);
  }, []);
  useEffect(() => () => {
    if (confirmTimer.current) clearTimeout(confirmTimer.current);
  }, []);

  const close = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    disarmSwitch();
    // Focus goes home FIRST: the page owns the remote for the whole exit.
    restore.current?.();
    restore.current = null;
    // (the strip slides out from `closing`, then calls onSlideEnd)
  }, [disarmSwitch]);

  const onSlideEnd = useCallback((e: {nativeEvent: SlideEndEvent}) => {
    if (e.nativeEvent.open || !closingRef.current) return;
    closingRef.current = false;
    setClosing(false);
    setOpen(false);
  }, []);

  // The no-animation exits (navigating away, losing the screen): the panel
  // must not linger over a screen that is changing under it.
  const instantClose = useCallback(() => {
    closingRef.current = false;
    setClosing(false);
    setOpen(false);
  }, []);

  // Announce the open panel to focus.ts, so per-screen key handlers (the grid
  // up-escapes) go quiet while the rail owns the remote. Effect-based, so every
  // way the panel closes — RIGHT, Back, blur, navigation — retracts it.
  useEffect(() => {
    if (!open || closing) return;
    noteRail(true);
    return () => noteRail(false);
  }, [open, closing]);

  const onTV = useCallback(
    (evt: {eventType: string}) => {
      const t = evt.eventType;
      if (closingRef.current) return;
      if (!open) {
        // LEFT from the leftmost focusable of the page. Anywhere else the press
        // is the page's own business and the platform has already moved focus.
        //
        // focusJustMoved: NOT if this very press is the one that carried focus
        // to the edge. The native focus move and this JS event race, and when
        // the focus event wins, `atLeftEdge()` is already true for the press
        // that landed there — so one press both moved a card AND opened the
        // rail (the reported "one press acts twice near the side panel"). A
        // press made FROM the edge moves no focus and passes untouched.
        // 120ms: wide enough to cover the native-focus-event → JS-key-event gap
        // of one press, narrow enough that a deliberate two-key sequence
        // (DOWN, then LEFT toward the rail) is not swallowed — and closing a
        // trap (picker, panel, the rail itself) restores focus, which also
        // stamps the clock, so a long window made LEFT briefly deaf after
        // every dismissal.
        // pressMovedFocus: the same, for a key held longer than 120ms — JS
        // only hears the key come UP, the focus engine moved on its way down.
        if (t === 'left' && atLeftEdge() && !focusJustMoved(120) && !pressMovedFocus()) {
          restore.current = captureFocus();
          noteOwnFocusMove();
          setOpen(true);
        }
        return;
      }
      // RIGHT leaves the rail; the panel traps it so the platform cannot also
      // move focus into the page behind.
      if (t === 'right') {
        close();
        return;
      }
      // The two ends wrap (§5.4). The panel traps UP and DOWN, so at an end the
      // platform does nothing and this is the only thing that moves focus.
      //
      // NOT when this very press already moved focus. The native focus move and
      // this key event race, and when the focus event lands first an UP from
      // Home has already put focus on Search by the time we read `at` — so the
      // wrap fired on top of it and the press landed on the profile pill, with
      // Search reachable only by wrapping the other way (Mi TV, 2026-10-06).
      // A press made AT the end moves no focus and wraps as before.
      if (focusJustMoved(120) || pressMovedFocus()) return;
      const to = t === 'up' && at.current === 0 ? ITEMS.length - 1 : t === 'down' && at.current === ITEMS.length - 1 ? 0 : -1;
      if (to < 0 || !items.current[to]?.requestTVFocus) return;
      noteOwnFocusMove();
      items.current[to]?.requestTVFocus?.();
    },
    [open, close],
  );
  // The gates — this screen must be the live one and no trap may be up — belong
  // to useTVKeys, which every global handler in the app goes through.
  const live = useTVKeys(onTV, {deaf: disabled});

  // While this screen is live and the panel is closed, a screen handler may
  // open the rail by request (Home's hero: UP).
  useEffect(() => {
    if (!live || open || disabled) return;
    const fn = () => {
      restore.current = captureFocus();
      noteOwnFocusMove();
      setOpen(true);
    };
    setRailOpener(fn);
    return () => clearRailOpener(fn);
  }, [live, open, disabled]);

  // Closing on blur matters: navigating from a rail item leaves this screen with
  // the rail still open behind it, and coming back would show it expanded with
  // focus somewhere else.
  useEffect(() => {
    if (!live && open) {
      restore.current = null;
      instantClose();
    }
  }, [live, open, instantClose]);


  useEffect(() => {
    if (!open || !live) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => sub.remove();
  }, [open, live, close]);

  // Nothing at all while a modal owns the screen — not even the collapsed strip,
  // which would otherwise sit on top of the panel.
  if (disabled) return null;

  const go = (key: NavSection | 'profile') => {
    // Children mode (2026-11-11): no switching profile — the pill opens
    // Children mode, where leaving it (with the passcode) is the way back.
    if (key === 'profile' && me?.kids) {
      restore.current = null;
      instantClose();
      disarmSwitch();
      (navigation as {navigate: (name: string) => void}).navigate('ChildMode');
      return;
    }
    if (key === 'profile' && !confirmSwitch) {
      // Arm. The pill relabels itself; a second press inside the window is the
      // real switch, and moving anywhere else disarms.
      setConfirmSwitch(true);
      if (confirmTimer.current) clearTimeout(confirmTimer.current);
      confirmTimer.current = setTimeout(() => setConfirmSwitch(false), 4000);
      return;
    }
    // Do NOT restore focus on the way out: this screen is being left. Restoring
    // would hand focus to an element that is about to unmount.
    restore.current = null;
    instantClose();
    disarmSwitch();
    if (key === 'profile') switchProfile();
    else goSection(navigation as never, active, key);
  };

  // autoFocus alone is NOT enough — a focus guide only redirects focus
  // that is already entering it, it does not claim focus on mount. The
  // claim below lands on the active section, which is both the site's
  // "you are here" and the most useful place to start.
  const guide = (
    <TVFocusGuideView
      autoFocus
      trapFocusLeft
      trapFocusRight
      trapFocusUp
      trapFocusDown
      style={styles.panelInner}>
      {/* `.nav-logo` — not focusable (index.html:52). */}
      <View style={styles.logo}>
        <Image source={LOGO_OPEN} style={[styles.mark, styles.markOpen]} />
        <Text style={styles.wordmark}>Aurora</Text>
      </View>
      {ITEMS.map((it, i) => {
        const row = (
          <NavItem
            key={it.key}
            uiId={NAV_UI[it.key]}
            label={it.label}
            icon={it.icon}
            iconSize={it.iconSize}
            withLabel={it.withLabel}
            dot={it.key === 'new' && newUnseen}
            // ...and not focusable while the panel is shut either: at a cold
            // start Android's first focus search ran before Home's hero had
            // mounted, found these rows (off-screen but focusable), and the
            // rail came up open on its own (lab build, 2026-10-09 - a race
            // the real app can lose too). LEFT-at-edge and the hero's UP open
            // the panel by state, then `claimFocus` lands on a row.
            focusDisabled={closing || !open}
            profile={it.key === 'profile' ? me?.avatar || '🍿' : undefined}
            profileImage={it.key === 'profile' ? me?.avatarImage || null : undefined}
            profileColor={it.key === 'profile' ? me?.color : undefined}
            kids={it.key === 'profile' && !!me?.kids}
            name={
              it.key === 'profile'
                ? confirmSwitch
                  ? 'Press again'
                  : me?.name || 'Profile'
                : undefined
            }
            on={it.key === active}
            claimFocus={it.key === active}
            ref={(n: NodeRef) => {
              items.current[i] = n;
            }}
            onFocused={f => {
              if (!f) return;
              at.current = i;
              // Focus moved to ANOTHER item: an armed switch disarms.
              if (it.key !== 'profile' && confirmTimer.current) disarmSwitch();
            }}
            onPress={() => go(it.key)}
          />
        );
        // `.nav-spacer { flex: 1 }` — on a rail it pushes the gear and the
        // profile pill to the bottom.
        return i === FOOT_FROM ? (
          <React.Fragment key={`${it.key}-foot`}>
            <View style={styles.spacer} />
            {row}
          </React.Fragment>
        ) : (
          row
        );
      })}
    </TVFocusGuideView>
  );

  return (
    <>
      <AuroraRailPanel part="strip" link={link} open={open} closing={closing} onSlideEnd={onSlideEnd} pointerEvents="none" style={styles.strip}>
        <Image source={LOGO} style={styles.mark} />
        <View style={styles.dots}>
          {NAV_SECTIONS.map(s => (
            <View key={s.key} style={[styles.dot, s.key === active && styles.dotOn]} />
          ))}
        </View>
      </AuroraRailPanel>
      {open ? (
        <AuroraRailPanel part="panel" link={link} lite={isLite()} style={styles.panel}>
          {guide}
        </AuroraRailPanel>
      ) : null}
    </>
  );
}

// `.nav-item:focus { color: #0b0c14; background: #fff }` — a focused item does
// not merely get a ring, it INVERTS. That is the most recognisable thing about
// the site's nav, and it needs the label colour to flip, so this holds focus
// state. Eight items that live as long as the panel; the no-re-render rule is
// about the ninety cards in a shelf.
// [analytics] which control each rail item is — uiId (docs/analytics.md)
const NAV_UI: Record<string, string> = {search: 'nav.search', home: 'nav.home', movies: 'nav.movies', shows: 'nav.shows', list: 'nav.mylist'}; // uiId
Object.assign(NAV_UI, {ai: 'nav.ai', settings: 'nav.settings', profile: 'nav.profile'}); // uiId
NAV_UI.calendar = 'nav.calendar'; // uiId (the Calendar, after AI)
function NavItem({
  uiId,
  label,
  icon,
  iconSize,
  withLabel,
  profile,
  profileImage,
  profileColor,
  kids,
  name,
  on,
  claimFocus,
  focusDisabled,
  dot,
  onFocused,
  onPress,
  ref,
}: {
  label: string;
  icon?: IconName;
  iconSize?: number;
  // Draw the label beside the icon instead of the icon alone.
  withLabel?: boolean;
  // A small accent dot after the label — "there is something new here".
  dot?: boolean;
  profile?: string;
  profileImage?: string | null;
  profileColor?: string | null;
  // Children mode is on: the website's mint mark (screens.css `html[data-kids] #nav-profile`)
  kids?: boolean;
  name?: string;
  on?: boolean;
  claimFocus?: boolean;
  focusDisabled?: boolean;
  onFocused: (focused: boolean) => void;
  onPress: () => void;
  uiId?: string;
  ref?: (node: NodeRef) => void;
}) {
  const [focused, setFocused] = useState(false);
  // `.nav-profile` is a --surface pill with a plain white ring on focus
  // (components.css:77-95) — it does not invert.
  if (profile != null) {
    return (
      <Focusable
        round
        ref={ref as never}
        edgeLeft
        focusDisabled={focusDisabled}
        accessibilityLabel={name}
        hasTVPreferredFocus={claimFocus}
        onFocusChange={onFocused}
        uiId={uiId}
      onPress={onPress}
        style={styles.profile}>
        <View style={[styles.avatar, {backgroundColor: profileColor || colors.surfaceHover}, kids && styles.avatarKids]}>
          {profileImage ? (
            <Image
              source={imgSrc(profileImage) || undefined}
              style={styles.avatarImg}
              resizeMode="cover"
              fadeDuration={0}
            />
          ) : (
            <Text style={styles.avatarGlyph}>{profile}</Text>
          )}
        </View>
        <Text style={styles.profileName} numberOfLines={1}>
          {name}
        </Text>
        {kids ? (
          <View style={styles.kidsPill}>
            <Text style={styles.kidsPillText}>KIDS</Text>
          </View>
        ) : null}
      </Focusable>
    );
  }
  // Unfocused labels used to take colors.textDim (#9aa1b5), which read fine
  // on flat black but went muddy over the aurora glow (elia). Near-white with
  // a hair of hierarchy below the active item's pure white, plus a dark cast
  // shadow (below) to lift the glyphs off the brightest bands.
  const fg = focused ? colors.bg : on ? colors.text : 'rgba(255,255,255,0.92)';
  return (
    <Focusable
      round
      ref={ref as never}
      focusDisabled={focusDisabled}
      // Every item in the rail is at the screen's left edge, so LEFT from any of
      // them is a no-op rather than a page press.
      edgeLeft
      // A focused item is a WHITE fill, so the ring takes the 3dp --bg gap
      // (§4.1) rather than being dropped. NavBar used ring="none" here, which
      // cost the separation shadow the white-on-white case needs. Always on
      // rather than conditional: its opacity is what fades, and swapping ring
      // type on the same frame focus lands is a flicker.
      light
      accessibilityLabel={label}
      hasTVPreferredFocus={claimFocus}
      highlightColor={colors.white}
      onFocusChange={f => {
        setFocused(f);
        onFocused(f);
      }}
      uiId={uiId}
      onPress={onPress}
      style={[styles.item, on && !focused && styles.itemOn]}>
      {icon && !withLabel ? <Icon name={icon} size={iconSize || 18} color={fg} /> : null}
      {icon && !withLabel ? null : (
        <View style={styles.itemRow}>
          {icon ? <Icon name={icon} size={iconSize || 18} color={fg} /> : null}
          <Text
            style={[styles.itemText, {color: fg}, !focused && styles.itemTextLift]}
            numberOfLines={1}>
            {label}
          </Text>
          {dot ? <View style={[styles.newDot, focused && styles.newDotOnLight]} /> : null}
        </View>
      )}
    </Focusable>
  );
}

const styles = StyleSheet.create({
  // `.nav` is position: fixed with z-index 100 (components.css:3-12); the
  // governing dimension becomes a width.
  strip: {
    position: 'absolute',
    top: 0,
    left: 0,
    bottom: 0,
    width: nav.rail,
    paddingTop: PAD_Y,
    alignItems: 'center',
    zIndex: 100,
  },
  panel: {
    position: 'absolute',
    top: 0,
    left: 0,
    bottom: 0,
    // railOpen of opaque body + the feather that bleeds it into the page.
    width: nav.railOpen + nav.feather,
    zIndex: 101,
  },
  // Expanded insets its content to the 48dp safe edge, so no label and nothing
  // focusable is ever inside the action-safe band (§4.6).
  panelInner: {
    flex: 1,
    width: nav.railOpen, // not the panel's — nothing focusable in the feather
    paddingLeft: 48,
    paddingRight: 16,
    paddingVertical: PAD_Y,
    // 3, and the rows' 44 floor below (were 4 and 48): with Calendar the panel holds
    // nine rows, and 27+46+9x48+10x4+27 = 572dp ran off a 540dp panel — the gear and
    // the profile pill went under its foot. 27+46+9x44+10x3+27 = 526.
    gap: 3,
  },
  // 26dp icon box, P18 x1.0 (components.css:39-41). Centred in the 72dp strip,
  // so it spans x = 23-49.
  // Drawn larger than the site's 26px (elia, 2026-10-08: it read as low-res —
  // 52 physical pixels on a 1080p panel). Each size has its own pixel-exact
  // asset per density (see LOGO above); the radius keeps the tile's 8/26 proportion.
  // The bare mark on a transparent square (docs/brand/tools/build.py), as the
  // site's `.logo-mark` - no tile behind it, so no radius and no box glow
  // (elia, 2026-10-09: "the logo should be just it").
  // Optically centred over the dots: the beam's mass sits on its flat left
  // side, so a box-centred mark read as standing left of them (measured on
  // the Mi TV: box centre 71.5 of 72, mass ~62). Nudged a seventh of its width.
  mark: {width: 28, height: 28, transform: [{translateX: 4}]},
  // Open: no nudge (nothing to centre over) - the mark's left edge sits on the
  // rows' text edge instead, see `logo`.
  markOpen: {width: 36, height: 36, transform: [{translateX: 0}]},
  // `.nav-logo { margin-right: 20px }` becomes a margin-bottom on a rail; gap 10
  // is the site's own (components.css:32,36). marginLeft 16 = the rows' own
  // paddingHorizontal, so the mark lines up with "Home", "Movies"... (elia,
  // 2026-10-09: "when the navbar is open the logo should be aligned with the
  // other elements").
  logo: {flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10, marginLeft: 16},
  // 1.3rem = 20.8px -> the --fs-row slot, 20dp (00-tokens §3.1(ii); the spec's
  // own table says 21, which its verifier finding 7 corrects to 20).
  wordmark: {color: colors.text, fontSize: 23, fontWeight: '800', letterSpacing: 0.4},
  // One dot per section, the active one filled — the vertical form of the
  // capsule's mark-over-dots. Redundant wayfinding: the screen itself says where
  // you are, which is why losing them to overscan costs nothing.
  dots: {marginTop: 10, gap: spacing.sm, alignItems: 'center'},
  // Like the hero's dots (elia, 2026-10-07): the active one is a lit pill,
  // taller since the rail runs down the screen, with the same soft glow.
  dot: {width: 5, height: 5, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.3)'},
  dotOn: {height: 16, backgroundColor: '#ffffff', boxShadow: '0 0 10px rgba(255,255,255,0.5)'},
  // `.nav-item { padding: 8px 16px }` at x1.0, with the 48dp focus floor: the
  // site's own item computes to 38.8px, so the floor bites.
  item: {
    alignSelf: 'stretch',
    minHeight: 44, // (see panelInner's gap: nine rows on 540dp)
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 16,
    backgroundColor: 'transparent',
  },
  // `.nav-item.active { color: --text; background: --surface }`.
  itemOn: {backgroundColor: colors.surface},
  itemText: {fontSize: ITEM_TEXT, fontWeight: '600'},
  itemRow: {flexDirection: 'row', alignItems: 'center', gap: 8},
  newDot: {width: 7, height: 7, borderRadius: 4, backgroundColor: colors.accent},
  newDotOnLight: {backgroundColor: colors.accentStrong},
  // The cast shadow that keeps unfocused labels legible over the aurora.
  // Dropped while focused: dark-on-white with a dark halo looks smudged.
  itemTextLift: {
    textShadowColor: 'rgba(8,9,16,0.9)',
    textShadowOffset: {width: 0, height: 1},
    textShadowRadius: 6,
  },
  spacer: {flex: 1},
  // `.nav-profile { padding: 5px 14px 5px 6px; gap: 10px }` at x1.0.
  // marginTop 6: the focused Settings row's ring (scaled, 3dp outside the row) sat ON
  // the pill's top edge (Mi TV, 2026-11-10). The spacer above Settings gives it.
  profile: {
    alignSelf: 'stretch',
    marginTop: 6,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 5,
    paddingLeft: 6,
    paddingRight: 14,
    backgroundColor: colors.surface,
  },
  // `.avatar` 30px — an icon box, fixed at x1.0 (P18), with a 16dp glyph.
  avatar: {width: 30, height: 30, borderRadius: 999, alignItems: 'center', justifyContent: 'center'},
  avatarGlyph: {fontSize: 16},
  avatarImg: {width: '100%', height: '100%', borderRadius: 999},
  // `.nav-profile` 0.9rem = 14.4px, at the 14dp reading floor.
  profileName: {color: colors.text, fontSize: 14, fontWeight: '600', flexShrink: 1},
  // Children mode: the mint ring and the KIDS pill (the website's #86efac on #0b1a12)
  avatarKids: {borderWidth: 2, borderColor: '#86efac'},
  kidsPill: {backgroundColor: '#86efac', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1},
  kidsPillText: {color: '#0b1a12', fontSize: 10, fontWeight: '800', letterSpacing: 0.7},
});
