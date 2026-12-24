// A titled horizontal shelf of poster cards.
//
// The focused card holds a fixed slot and the shelf slides under it, so the eye
// does not move; the shelf's last screen stands still, full. The track is a native view (AuroraRowView.kt)
// that starts the slide itself, on the UI thread, in the call that moved focus:
// one retargetable spring, so a held key bends a single journey instead of
// restarting it. Nothing on that path waits for JS.
//
// Without a FlatList the windowing is done here (rowWindow.ts): the cards that
// can be on screen for this focus plus a margin, following focus one card per
// press. The cards sit in recycled SLOTS (shelfPool.ts), so a step hands a
// mounted card a new title instead of building one.
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {View, Text, StyleSheet, TVFocusGuideView} from 'react-native';
import Card, {CARD_W, CARD_H, FRAME_W, FRAME_H} from './Card';
import {HeroItem} from '../api';
import {useUnderPanel} from '../focus';
import {cardFocused} from '../holdHint';
import {defer} from '../motion';
import {aheadOf, At, Dir, MARGINS, MARGINS_LOW, mostSlid, mountedAt, moved, nextRun, RowGeom, Run, runMargins, visibleRange} from '../rowWindow';
import {prefetchable} from '../cardArt';
import {ROW_GAP} from '../homeLayout';
import {artIdle, limits} from '../artPrefetch';
import {isLowRam} from '../perfTier';
import {dealSlots, handOver, newPool} from '../shelfPool';
import {pinFocused} from '../shelfPin';
import AuroraRow from '../specs/AuroraRowNativeComponent';
import theme, {useTvMetrics} from '../theme';

const {colors, fontSize, spacing, CLEARANCE, CANCEL} = theme;

// Cards to the LEFT of the focused one once the row slides: one, so the row
// reads as a strip with something behind you.
const LEAD = 1;

/** What Home asks of its first shelf: the focus on the card that had it last, or on the first one. */
export type RowApi = {requestTVFocus: () => void; first: () => void};
// A press this soon after the title under the ring was replaced was meant for the one that stood there.
const MEANT_MS = 450;
// A card asked for by its place is mounted by then.
const MADE_MS = 60;

// What identifies a card on the shelf (shelfPool.ts).
const keyOf = (item: HeroItem, index: number) => item.id || item.imdbId || `${item.title}-${index}`;
// The same identity without the index, for shelfPin.ts (a title that moved must still be found):
// Continue Watching's cards by their series, as homeMerge.ts itemKey.
const pinKey = (item: HeroItem) => item.seriesKey || item.id || item.imdbId || item.title;

// A shelf's geometry, for rowWindow.ts. A wide shelf is Continue Watching,
// which draws the frame card.
export const shelfGeom = (wide: boolean, viewportW: number): RowGeom => ({
  step: (wide ? FRAME_W : CARD_W) + spacing.md,
  cardW: wide ? FRAME_W : CARD_W,
  contentLeft: spacing.contentLeft,
  right: spacing.pageX,
  viewportW,
  lead: LEAD,
});

/** A card in its place, drawn again only when either changes. (Absolute: a card that comes or goes never
 *  moves those on screen.) */
const Slot = React.memo(({left, ...card}: {left: number} & React.ComponentProps<typeof Card>) => (
  <View style={[styles.slot, {left}]}>
    <Card {...card} />
  </View>
));

// A shelf nobody has focused holds only what shows: 7 posters or 4 frames. The
// focused one adds a margin (rowWindow.ts) that stays small on purpose: every
// mounted card holds a decoded picture, and Home keeps every shelf you passed.
function Row({
  title,
  items,
  onSelect,
  onItemFocus,
  rowIndex,
  wide,
  onRemove,
  caption,
  holdsFocus,
  aside,
  api: out,
  opens,
  follows,
}: {
  title: string;
  // stands beside the heading, and draws itself anew without the shelf
  aside?: React.ReactNode;
  // (these four are Home's first shelf's: the same functions for as long as it is there)
  api?: React.RefObject<RowApi | null>;
  // Home opens with the focus on the first card: asked once, as the shelf is made
  opens?: () => boolean;
  // nobody has touched the remote: what a new answer puts first is put under the focus
  follows?: () => boolean;
  // [household] the cards print their own line (item.meta, "From Dana") — Card's `caption`
  caption?: boolean;
  items: HeroItem[];
  onSelect: (item: HeroItem) => void;
  // Bubbled up from the cards so Home can spotlight whatever has focus. It is
  // handed `rowIndex` back, so the caller can pass ONE function to every row:
  // a function made per row per render (an inline arrow) is a new prop each
  // time, and this memoised Row — and through `focusCard` every memoised Card
  // in it — then re-renders whenever the caller does.
  onItemFocus?: (item: HeroItem, rowIndex: number) => void;
  rowIndex?: number;
  // Continue Watching draws landscape cards; every other shelf uses posters.
  wide?: boolean;
  // Continue Watching only — draws the ✕ and binds long-press OK to removal.
  onRemove?: (item: HeroItem) => void;
  // Whether focus is on this shelf now (Home's own record, one function for every row): only then does
  // the title it is on keep its place when the shelf is read again, and never against the billboard.
  holdsFocus?: (rowIndex: number) => boolean;
}) {
  const {width} = useTvMetrics();
  const geom = useMemo(() => shelfGeom(!!wide, width), [wide, width]);
  // Every card in the row is absolutely positioned, so none of them contributes
  // height and the track would collapse to nothing. Both card shapes have a
  // known size (Card.tsx owns the geometry), so the row states it outright.
  const cardH = wide ? FRAME_H : CARD_H;
  const n = items ? items.length : 0;
  // Where focus is and which way it is travelling: what the window is derived from.
  const [at, setAt] = useState<At>(null);
  const {from, to} = mountedAt(at, n, geom);
  // What is committed, for the check below.
  const shown = useRef({from, to});
  useEffect(() => {
    shown.current = {from, to};
  }, [from, to]);
  const lastIdx = useRef(0);
  // RE-READ UNDER FOCUS (shelfPin.ts): the title focus is on stays at the
  // index focus is on, so the window, the slide and the pool — all derived
  // from that index — still hold it, and the card is not unmounted under the
  // focus Android gives back on BACK.
  const focusKey = useRef<string | null>(null);
  // Read through a ref: `items` in focusCard's deps would hand every card a
  // new onFocus (and a re-render) each time Home's data is replaced.
  const itemsRef = useRef<HeroItem[]>([]);
  const pool = useRef(newPool()).current;
  // The title the ring was on when a new answer put another one there.
  const replaced = useRef<{at: number; was: HeroItem} | null>(null);
  const list = useMemo(() => {
    const now = items || [];
    const lit = focusKey.current != null && holdsFocus?.(rowIndex ?? 0);
    // Home was opened on the first card and nobody has touched the remote: what they saw last, on whatever
    // device, stands under the ring, in the view that has the focus.
    const was = itemsRef.current[0];
    if (lit && was && now[0] && lastIdx.current === 0 && pinKey(now[0]) !== focusKey.current && follows?.()) {
      pool.had = keyOf(now[0], 0);
      pool.slots = handOver(pool.slots, keyOf(was, 0), pool.had);
      replaced.current = {at: Date.now(), was};
      return now;
    }
    return pinFocused(now, pinKey, lit ? {key: focusKey.current!, index: lastIdx.current} : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);
  itemsRef.current = list;
  // For Home, which gives its first shelf the focus: that shelf's cards by their place. (One ref function per
  // place, made once: a new one each render would draw every card again.)
  const cardEls = useRef(new Map<number, {requestTVFocus?: () => void}>()).current;
  const refFns = useRef(new Map<number, (el: View | null) => void>()).current;
  const refFor = (index: number) => {
    let fn = refFns.get(index);
    if (!fn) {
      fn = (el: View | null) => {
        if (el) cardEls.set(index, el as unknown as {requestTVFocus?: () => void});
        else cardEls.delete(index);
      };
      refFns.set(index, fn);
    }
    return fn;
  };
  const under = useUnderPanel(); // (Home comes in while a panel is up: OK there would play what lies under it)
  const claims = useRef<boolean | undefined>(undefined);
  if (claims.current === undefined) claims.current = !under && !!opens?.();
  useLayoutEffect(() => {
    if (!out) return;
    const go = (index: number) => {
      const el = cardEls.get(index);
      el?.requestTVFocus?.();
      return !!el;
    };
    const first = () => {
      if (go(0)) return;
      setAt(p => moved(p, 0, -1, isLowRam() ? MARGINS_LOW : MARGINS, itemsRef.current.length, geom));
      setTimeout(() => go(0), MADE_MS);
    };
    out.current = {first, requestTVFocus: () => void (go(lastIdx.current) || first())};
    return () => {
      out.current = null;
    };
  }, [out, cardEls, geom]);
  const dirRef = useRef<Dir>(1);
  // the run of presses this one belongs to (rowWindow.ts runMargins)
  const runRef = useRef<Run | null>(null);
  const focusCard = useCallback(
    (item: HeroItem, index: number) => {
      claims.current = false;
      onItemFocus?.(item, rowIndex ?? 0);
      if (!follows?.()) cardFocused(); // (not as Home opens: its first words are not about a button)
      focusKey.current = pinKey(item);
      pool.had = pool.keys[index];

      const same = index === lastIdx.current; // focus came back to the shelf, or only passes it
      if (!same) dirRef.current = index > lastIdx.current ? 1 : -1;
      lastIdx.current = index;
      const dir = dirRef.current;
      // a held key leads further, either way (rowWindow.ts runMargins)
      runRef.current = nextRun(runRef.current, dir, Date.now());
      const m = runMargins(isLowRam() ? MARGINS_LOW : MARGINS, runRef.current.n);
      const list = itemsRef.current || [];
      const count = list.length;

      // A card of this focus's resting viewport is not mounted yet: the
      // margin was used up (commits running 2+ presses late, or a turn).
      const v = visibleRange(index, count, geom);
      const behind = v.last >= shown.current.to || v.first < shown.current.from;
      if (behind) {
        console.log(`[row] behind row=${rowIndex ?? 0} idx=${index} visible=${v.first}..${v.last} mounted=${shown.current.from}..${shown.current.to - 1}`);
      }

      // The window follows focus — off the input path, because it changes
      // what is mounted. One card per press in a steady run.
      // EXCEPT when a card that is on screen is missing: then the window is
      // committed NOW (an urgent update, the next frame), not in a transition
      // that a held key's stream of urgent work can keep postponing — the card
      // used to arrive a press or more late (Mi TV, 2026-10-18).
      // And a shelf only passed on the way down needs no more than it has: its
      // window widens with the first step along it.
      const follow = () => setAt(p => moved(p, index, dir, m, count, geom));
      if (behind) follow();
      else if (!same) defer(follow);

      // And when the remote rests: the pictures of the cards beyond the
      // window, the way focus was travelling (artPrefetch.ts).
      artIdle('row', () => aheadOf(shown.current, dir, count, limits().row).map(i => prefetchable(list[i], {wide, frame: wide})));
    },
    [onItemFocus, follows, rowIndex, geom, wide, pool],
  );

  // The slots: which title each one shows, and where on the shelf.
  const slots = useMemo(() => dealSlots(pool, list.map(keyOf), from, to, lastIdx.current), [pool, list, from, to]);
  // Another title stands under the ring: the one that was there is gone (a film finished, "Remove from this row",
  // children mode), or a newer one came before it (above). The view it was on shows the new one (shelfPool.ts),
  // focus has not moved, and Home hears which card that is.
  useEffect(() => {
    const index = Math.min(lastIdx.current, list.length - 1);
    if (index < 0 || focusKey.current == null || pinKey(list[index]) === focusKey.current || !holdsFocus?.(rowIndex ?? 0)) return;
    // (adb logcat -s ReactNativeJS | grep "\[row\] gone")
    console.log(`[row] gone row=${rowIndex ?? 0} card=${focusKey.current} now idx=${index}`);
    focusCard(list[index], index);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list]);

  const press = useCallback(
    (item: HeroItem) => {
      const r = replaced.current;
      onSelect(r && item === itemsRef.current[0] && Date.now() - r.at < MEANT_MS ? r.was : item);
    },
    [onSelect],
  );

  if (!items || items.length === 0) return null;
  return (
    <View style={styles.row}>
      {aside ? (
        <View style={styles.head}>
          <Text style={[styles.title, styles.beside]}>{title}</Text>
          {aside}
        </View>
      ) : (
        <Text style={styles.title}>{title}</Text>
      )}
      {/* trapFocusLeft/Right: at the ends of a row, a horizontal press must be
          a no-op — without the traps Android's proximity search hops to a card
          in ANOTHER row, which reads as focus "jumping to the wrong place".
          These are more reliable here than they were over a ScrollView: on
          react-native-tvos 0.80+ a horizontal scroller's own focusSearch can
          bypass a focus guide entirely (react-native-tvos#1087), and there is no
          longer a scroller in the way. */}
      <TVFocusGuideView
        autoFocus
        trapFocusLeft
        trapFocusRight
        trapFocusUp={false}
        trapFocusDown={false}
        style={styles.viewport}>
        <AuroraRow style={[styles.track, {height: cardH}]} step={geom.step} lead={geom.lead} contentLeft={geom.contentLeft} count={n} most={mostSlid(n, geom)}>
          {slots.map((index, slot) =>
            index < 0 ? null : (
              <Slot
                key={`slot-${slot}`}
                left={geom.contentLeft + index * geom.step}
                item={list[index]}
                index={index}
                ref={out ? refFor(index) : undefined}
                onPress={press}
                hasTVPreferredFocus={claims.current && index === 0}
                onFocus={focusCard}
                wide={wide}
                frame={wide}
                onRemove={onRemove}
                caption={caption}
                // Nothing sits to the left of card 0, so LEFT from it belongs
                // to the nav rail. trapFocusLeft below stops the platform
                // moving focus; NavRail's own handler answers the press.
                edgeLeft={index === 0}
              />
            ),
          )}
        </AuroraRow>
      </TVFocusGuideView>
    </View>
  );
}

export default React.memo(Row);

export const styles = StyleSheet.create({
  // Two poster shelves fill the screen exactly when one rests at the page's inset: heading 24, 13 + 5 to
  // the cards (the ring of a focused one takes 13), 186, 8, and this gap make 257 (homeLayout.ts EST_*).
  row: {marginBottom: ROW_GAP},
  title: {
    color: colors.text,
    fontSize: fontSize.row,
    lineHeight: 24,
    fontWeight: '700',
    letterSpacing: -0.3,
    marginBottom: 13,
    paddingLeft: spacing.contentLeft,
    paddingRight: spacing.pageX,
  },
  head: {flexDirection: 'row', alignItems: 'baseline'},
  beside: {paddingRight: 14},
  // No overflow:'hidden'. The cards that slide past the left edge are simply not
  // mounted (rowWindow.ts), and clipping here
  // would cut the focus halo off the top and bottom of every card — the same
  // slicing the vertical padding exists to prevent.
  // Padding AND the cancelling margins on the SAME box. Putting the margins on the row wrapper
  // instead pulls the heading up with them — measured on the Streamer, "New
  // Episodes" landed on top of the shelf above it. The padding is what stops a
  // focused card being sliced; the margins mean the page rhythm never pays for it
  // (net 5dp above / 8dp below).
  viewport: {
    paddingTop: CLEARANCE.above,
    paddingBottom: CLEARANCE.below,
    marginTop: CANCEL.top,
    marginBottom: CANCEL.bottom,
  },
  // Height comes from the absolutely-positioned cards, which contribute none, so
  // it is set from the tallest thing a slot can hold. `alignSelf: flex-start`
  // stops the track stretching to the row's full width.
  track: {alignSelf: 'flex-start'},
  slot: {position: 'absolute', top: 0},
});
