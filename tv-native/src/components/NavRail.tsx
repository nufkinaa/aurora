// The left nav rail, on every screen but the profile gate.
//
// It owns its own axis: LEFT from the leftmost thing on the page opens it, RIGHT or Back closes
// it, and UP/DOWN never mean anything but "move a row".
//   closed: a passive strip of icons, the lit one is where you are. Nothing in it takes focus.
//   open: the words come out beside the same icons, which do not move, drawn OVER the page. It
//     never reflows content, which would move the focused item out from under its ring.
//
// The LEFT gesture is bound here, once. Screens only mark their leftmost focusables with
// `edgeLeft`; focus.ts turns that into the one fact read here.
//
// The drawing and the slide are native (AuroraRailPanelView.kt, mounted twice: the strip and the
// panel), driven by this component's `open` / `closing`. The keys, the traps, focus capture and
// restore, and the items are this file's.
//
// The panel's rows are made while the remote rests, a few at a time, and stay, out of sight: LEFT
// only has to slide them in. (Made on the press they were 0.2 seconds of nothing on a Mi TV.) Pressed
// sooner, the rest of them are made then.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  BackHandler,
  TVFocusGuideView,
} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import Face from './Face';
import Focusable from './Focusable';
import Icon, {IconName} from './Icon';
import {useApp} from '../AppContext';
import {getAuthMode} from '../api';
import {afterFocusLeaves, atLeftEdge, captureFocus, clearRailOpener, noteOwnFocusMove, noteRail, pressMovedFocus, setRailOpener, useTVKeys} from '../focus';
import {goSection, useMe, useNewUnseen, NAV_SECTIONS, NavSection} from '../navSection';
import {canNavigate} from '../navLock';
import {openActions} from '../overlay';
import {isLite} from '../perfTier';
import {dropPageAhead, pageAhead} from '../pageAhead';
import {leaveSections, pressSection, warmSection} from '../prefetch';
import {whenSettled} from '../settle';
import AuroraRailPanel, {SlideEndEvent} from '../specs/AuroraRailPanelNativeComponent';
import theme from '../theme';
import {useWrappedShortcut, WRAPPED_LABEL} from '../wrappedSeason';

const {colors, nav} = theme;

// Baked at the pixels it is drawn with (28 dp), so a TV never rescales it.
const LOGO = require('../assets/logo-mark.png');

type Item = {key: NavSection | 'profile' | 'wrapped'; label: string; icon?: IconName; foot?: boolean};
// One flat order, for UP/DOWN and the wrap at both ends.
const ITEMS: Item[] = [...NAV_SECTIONS, {key: 'profile', label: 'Profile', foot: true}];
// the same in the weeks of Wrapped: it stands after the sections
const IN_SEASON: Item[] = [...ITEMS.filter(it => !it.foot), {key: 'wrapped', label: WRAPPED_LABEL, icon: 'star'}, ...ITEMS.filter(it => it.foot)];

type NodeRef = {requestTVFocus?: () => void} | null;

// One link per mounted rail, shared by its strip and its panel.
let railLinks = 0;

// The rows made ahead: this many at a time, once the page and the remote have been still for a while.
const ROWS_AT_ONCE = 2;
const REST_MS = 900;
const NEXT_MS = 80;

// (a title's page draws itself four times and more while it comes: the menu is the same all along)
export default React.memo(function NavRail({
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
  const rows = useWrappedShortcut() ? IN_SEASON : ITEMS;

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
  // How many of the panel's rows are made already.
  const [made, setMade] = useState(0);
  // Who had focus before the rail took it, so closing can give it straight back.
  const restore = useRef<ReturnType<typeof captureFocus> | null>(null);
  // The panel's focusables, for the wrap at either end.
  const items = useRef<NodeRef[]>([]);
  const at = useRef(0);
  const close = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    // Focus goes home FIRST: the page owns the remote for the whole exit.
    restore.current?.();
    restore.current = null;
    // (the strip slides out from `closing`, then calls onSlideEnd)
  }, []);

  const onSlideEnd = useCallback((e: {nativeEvent: SlideEndEvent}) => {
    if (e.nativeEvent.open || !closingRef.current) return;
    closingRef.current = false;
    setClosing(false);
    setOpen(false);
    setMade(ALL);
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
    noteRail(true, restore.current, close);
    return () => {
      noteRail(false);
      leaveSections();
      dropPageAhead();
    };
  }, [open, closing, close]);

  const onTV = useCallback(
    (evt: {eventType: string}) => {
      const t = evt.eventType;
      if (closingRef.current) return;
      if (!open) {
        // LEFT from the leftmost focusable of the page. Anywhere else the press
        // is the page's own business and the platform has already moved focus.
        //
        // NOT if this very press is the one that carried focus
        // to the edge. The native focus move and this JS event race, and when
        // the focus event wins, `atLeftEdge()` is already true for the press
        // that landed there — so one press both moved a card AND opened the
        // rail (the reported "one press acts twice near the side panel"). A
        // press made FROM the edge moves no focus and passes untouched.
        // 120ms, of any move: wide enough to cover the native-focus-event → JS-key-event gap
        // of one press, narrow enough that a deliberate two-key sequence
        // (DOWN, then LEFT toward the rail) is not swallowed — and closing a
        // trap (picker, panel, the rail itself) restores focus, which also
        // stamps the clock, so a long window made LEFT briefly deaf after
        // every dismissal. For a key held longer the ORDER of the two answers.
        // (A press that found nowhere to go is told as it goes down, and is
        // neither: the rail comes without waiting for the key to come up.)
        if (t === 'left' && atLeftEdge() && !pressMovedFocus(120)) {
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
      if (pressMovedFocus(120)) return;
      const to = t === 'up' && at.current === 0 ? rows.length - 1 : t === 'down' && at.current === rows.length - 1 ? 0 : -1;
      if (to < 0 || !items.current[to]?.requestTVFocus) return;
      noteOwnFocusMove();
      items.current[to]?.requestTVFocus?.();
    },
    [open, close, rows],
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

  // (sliding out, it is shut already: Back is the page's)
  useEffect(() => {
    if (!open || closing || !live) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => sub.remove();
  }, [open, closing, live, close]);

  // (a page under another one keeps none)
  useEffect(() => {
    if (!live) setMade(0);
    else if (!open && !disabled && made < rows.length) return whenSettled(() => setMade(n => n + ROWS_AT_ONCE), made ? NEXT_MS : REST_MS);
  }, [live, open, disabled, made, rows.length]);

  const kids = !!me?.kids;
  const face = useMemo(
    () => ({name: me?.name || '', emoji: me?.avatar, uri: me?.avatarImage, color: me?.color, kids}),
    [me?.name, me?.avatar, me?.avatarImage, me?.color, kids],
  );
  // What a row does, always as of now: the rows themselves are made once.
  const now = useRef<RowDoes>(null as never);

  // Nothing at all while a modal owns the screen — not even the collapsed strip,
  // which would otherwise sit on top of the panel.
  if (disabled) return null;

  const go = (key: Item['key']) => {
    if (key === 'profile' && !me?.kids) {
      close();
      afterFocusLeaves(() => askWhoElse(me?.name, switchProfile));
      return;
    }
    if (key === 'wrapped') {
      if (!canNavigate(navigation as never)) return close();
      (navigation as unknown as {push: (name: string) => void}).push('Wrapped');
    } else if (key !== 'profile') {
      // (already there: the menu shuts as with RIGHT, and the page has its focus back)
      if (!goSection(navigation as never, active, key)) return close();
      // (Children mode: nobody switches; leaving it, with the passcode, is the way back)
    } else (navigation as {navigate: (name: string) => void}).navigate('ChildMode');
    // The page is left with its focus where it was: that is what it, and the system, come back to.
    restore.current?.();
    restore.current = null;
    instantClose();
  };

  now.current = {
    node: (i, n) => {
      items.current[i] = n;
    },
    focused: (i, on) => {
      if (!on) return;
      at.current = i;
      warmSection(rows[i].key, pageAhead);
    },
    press: i => go(rows[i].key),
  };
  const here = rows.findIndex(it => it.key === active);
  const rowFor = (it: Item) => {
    const i = rows.indexOf(it);
    if (!open && i >= made) return null;
    const profile = it.key === 'profile';
    return (
      <NavItem
        key={it.key}
        i={i}
        now={now}
        uiId={NAV_UI[it.key]}
        label={profile ? me?.name || 'Profile' : it.label}
        icon={it.icon}
        face={profile ? face : undefined}
        dot={it.key === 'settings' && newUnseen}
        on={i === here}
        // (made ahead, it gets the focus from the panel's `first`)
        claimFocus={open && i === here && i >= made}
      />
    );
  };

  return (
    <>
      <AuroraRailPanel part="strip" link={link} open={open} closing={closing} onSlideEnd={onSlideEnd} pointerEvents="none" style={styles.strip}>
        <Icons rows={rows} active={active} face={face} />
      </AuroraRailPanel>
      {open || made ? (
        <AuroraRailPanel part="panel" link={link} lite={isLite()} open={open} closing={closing} first={here} style={styles.panel}>
          <TVFocusGuideView autoFocus trapFocusLeft trapFocusRight trapFocusUp trapFocusDown style={styles.panelInner}>
            <Layout word rows={rows} item={rowFor} />
          </TVFocusGuideView>
        </AuroraRailPanel>
      ) : null}
    </>
  );
});
const ALL = 99;
type RowDoes = {node: (i: number, n: NodeRef) => void; focused: (i: number, on: boolean) => void; press: (i: number) => void};

const Icons = React.memo(({rows, active, face}: {rows: Item[]; active: NavSection; face: React.ComponentProps<typeof MyFace>}) => (
  <Layout
    rows={rows}
    item={it =>
      it.key === 'profile' ? (
        <View key={it.key} style={styles.row}>
          <MyFace {...face} />
        </View>
      ) : (
        <View key={it.key} style={styles.row}>
          <View style={styles.icon}>
            <Icon name={it.icon!} size={22} color={it.key === 'wrapped' ? colors.star : it.key === active ? colors.white : 'rgba(244,243,250,0.58)'} />
          </View>
        </View>
      )
    }
  />
));

/** Somebody else: asked once, or one press too many leaves the profile. (On a server where everybody signs in,
 *  this TV signs out for it.) */
export const askWhoElse = (name: string | undefined, leave: () => void) => {
  const signs = getAuthMode() === 'closed';
  openActions({
    title: 'Somebody else?',
    sub: signs ? 'This TV signs out first. Coming back takes the code or your password.' : undefined,
    items: [
      {label: signs ? 'Sign out' : 'Choose who is watching', onPress: leave},
      {label: `Stay as ${name || 'you are'}`, onPress: () => {}},
    ],
  });
};

// The same places, closed and open: the mark and the sections at the top, clear of the horizon that
// crosses the strip on Home and on a title's page; Settings and the profile at the foot.
const Layout = ({rows, item, word}: {rows: Item[]; item: (it: Item) => React.ReactNode; word?: boolean}) => (
  <View style={styles.layout}>
    <View style={styles.logo}>
      <Image source={LOGO} style={styles.mark} fadeDuration={0} />
      {word ? <Text style={styles.wordmark}>Aurora</Text> : null}
    </View>
    <View style={styles.sections}>{rows.filter(it => !it.foot).map(item)}</View>
    <View>{rows.filter(it => it.foot).map(item)}</View>
  </View>
);

// (Children mode: a green ring. Its own view: Android draws a border that is put on one already there square.)
const MyFace = ({kids, ...who}: React.ComponentProps<typeof Face> & {kids: boolean}) => (
  <View key={kids ? 'ring' : 'bare'} style={[styles.avatar, kids && styles.avatarKids]}>
    <Face {...who} size={kids ? 24 : 28} />
  </View>
);

// [analytics] which control each rail item is: uiId (docs/analytics.md)
const NAV_UI: Record<string, string> = {search: 'nav.search', home: 'nav.home', movies: 'nav.movies', shows: 'nav.shows', list: 'nav.mylist'}; // uiId
Object.assign(NAV_UI, {ai: 'nav.ai', settings: 'nav.settings', profile: 'nav.profile', calendar: 'nav.calendar', wrapped: 'home.wrapped'}); // uiId

const NavItem = React.memo(function NavItem({
  i,
  now,
  uiId,
  label,
  icon,
  face,
  on,
  claimFocus,
  dot,
}: {
  i: number;
  now: React.RefObject<RowDoes>;
  label: string;
  icon?: IconName;
  face?: React.ComponentProps<typeof MyFace>;
  // "There is something new here".
  dot?: boolean;
  on?: boolean;
  claimFocus?: boolean;
  uiId?: string;
}) {
  return (
    <Focusable
      ref={useCallback((n: unknown) => now.current.node(i, n as NodeRef), [now, i])}
      noScale
      // every row is at the screen's left edge: LEFT from it is a no-op
      edgeLeft
      accessibilityLabel={label}
      hasTVPreferredFocus={claimFocus}
      onFocusChange={useCallback((f: boolean) => now.current.focused(i, f), [now, i])}
      uiId={uiId}
      onDown={pressSection}
      onPress={() => now.current.press(i)}
      style={styles.item}
      invert={ink => (
        <>
          {face ? <MyFace {...face} /> : <View style={styles.icon}><Icon name={icon!} size={22} color={icon === 'star' && ink !== colors.bg ? colors.star : ink} /></View>}
          <Text style={[styles.word, {color: ink}, !on && ink !== colors.bg && styles.wordOff]} numberOfLines={1}>
            {label}
          </Text>
          {face?.kids ? <Text style={[styles.kids, ink === colors.bg && {color: ink}]}>kids</Text> : null}
          {dot ? <View style={styles.newDot} /> : null}
        </>
      )}
    />
  );
});

const ROW_H = 44;
const styles = StyleSheet.create({
  strip: {position: 'absolute', top: 0, left: 0, bottom: 0, width: nav.rail, zIndex: 100},
  panel: {
    position: 'absolute',
    top: 0,
    left: 0,
    bottom: 0,
    // the opaque body, and the feather that bleeds it into the page
    width: nav.railOpen + nav.feather,
    zIndex: 101,
  },
  // (nothing focusable in the feather)
  panelInner: {flex: 1, width: nav.railOpen},
  layout: {flex: 1, paddingVertical: 24},
  logo: {height: 30, paddingLeft: 24, flexDirection: 'row', alignItems: 'center', gap: 12},
  // (the last of the seven ends at 376: the horizon meets the strip above 420)
  sections: {marginTop: 14, marginBottom: 'auto'},
  mark: {width: 28, height: 28},
  wordmark: {color: colors.text, fontSize: 21, fontWeight: '800', letterSpacing: -0.3},
  // icon box: x 23 to 51, so its middle stands in the 72 dp strip's
  row: {height: ROW_H, paddingLeft: 23, justifyContent: 'center'},
  icon: {width: 28, height: 28, alignItems: 'center', justifyContent: 'center'},
  item: {
    height: ROW_H,
    marginLeft: 10,
    marginRight: 12,
    // (10 + the 3 dp border + 10: the icon stays where it stood in the strip)
    paddingLeft: 10,
    paddingRight: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 14,
  },
  word: {fontSize: 17, fontWeight: '700', flexShrink: 1},
  wordOff: {color: colors.textDim, fontWeight: '600'},
  newDot: {width: 7, height: 7, borderRadius: 4, backgroundColor: colors.accentStrong},
  avatar: {width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center'},
  // Children mode: the mint ring and the word
  avatarKids: {borderWidth: 2, borderColor: '#86efac'},
  kids: {color: '#86efac', fontSize: 14, lineHeight: 20, fontWeight: '600'},
});
