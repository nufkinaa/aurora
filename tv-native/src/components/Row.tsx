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
import {cardFocused} from '../holdHint';
import {defer} from '../motion';
import {aheadOf, heldWindow, mostSlid, nextRun, restWindow, rowWindow, runMargins, visibleRange, Dir, Margins, MARGINS, MARGINS_LOW, Run, RowGeom, SETTLE_MS} from '../rowWindow';
import {prefetchable} from '../cardArt';
import {ROW_GAP} from '../homeLayout';
import {artIdle, limits} from '../artPrefetch';
import {isLowRam} from '../perfTier';
import {assignSlots, handOver, outside} from '../shelfPool';
import {pinFocused, Pin} from '../shelfPin';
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

// What identifies a card on the shelf (shelfPool.ts).
const keyOf = (item: HeroItem, index: number) => item.id || item.imdbId || `${item.title}-${index}`;
// The same identity without the index, for shelfPin.ts (a title that moved
// must still be found).
// (Continue Watching's cards by their series: homeMerge.ts itemKey)
const pinKey = (item: HeroItem) => item.seriesKey || item.id || item.imdbId || item.title;
// After a removal: past the sheet's close and its hand-back of focus, inside
// focus.ts's 120 ms rescue (which then finds focus taken and does nothing).
const REFOCUS_MS = 60;
// The shelf that last had a card focused (Row is Home's alone): the one whose
// focused title is held in place when its items are re-read (shelfPin.ts).
let pinShelf: object | null = null;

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
  // Whether focus is on this shelf now (Home's own record, one function for
  // every row): a Continue Watching title that left the row under the focus
  // hands it to the card now at its index only then — never pulling focus
  // back from the billboard (cw-fix).
  holdsFocus?: (rowIndex: number) => boolean;
}) {
  const {width} = useTvMetrics();
  const geom = useMemo(() => shelfGeom(!!wide, width), [wide, width]);
  // Every card in the row is absolutely positioned, so none of them contributes
  // height and the track would collapse to nothing. Both card shapes have a
  // known size (Card.tsx owns the geometry), so the row states it outright.
  const cardH = wide ? FRAME_H : CARD_H;
  const n = items ? items.length : 0;
  // Where focus is and which way it is travelling: what the window is derived
  // from. `m` null = nobody has focused this shelf yet (it holds what shows).
  // `keep`: what stays mounted while the slide is still travelling (rowWindow.ts
  // heldWindow) — null once the remote has rested.
  const [at, setAt] = useState<{f: number; dir: Dir; m: Margins | null; keep: {from: number; to: number} | null}>({f: 0, dir: 1, m: null, keep: null});
  const resting = at.m ? rowWindow(Math.max(0, Math.min(at.f, n - 1)), at.dir, n, geom, at.m) : restWindow(n, geom);
  const win = at.keep ? {from: Math.max(0, Math.min(at.keep.from, resting.from)), to: Math.min(n, Math.max(at.keep.to, resting.to))} : resting;
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (settle.current) clearTimeout(settle.current);
    },
    [],
  );
  const from = win.from;
  const to = win.to;
  // What is committed, for the check below.
  const shown = useRef(win);
  useEffect(() => {
    shown.current = {from, to};
  }, [from, to]);
  const lastIdx = useRef(0);
  // RE-READ UNDER FOCUS (shelfPin.ts): the title focus was on stays at the
  // index focus was on, so the window, the slide and the pool — all derived
  // from that index — still hold it, and the card is not unmounted under the
  // focus Android gives back on BACK. Only on the shelf that last held focus.
  const me = useRef({}).current;
  const focusKey = useRef<string | null>(null);
  const focusItem = useRef<HeroItem | undefined>(undefined);
  // The slots: which title each one shows.
  const slotKeys = useRef<(string | null)[]>([]);
  // Read through a ref: `items` in focusCard's deps would hand every card a
  // new onFocus (and a re-render) each time Home's data is replaced.
  const itemsRef = useRef<HeroItem[]>([]);
  // The title the ring was on when a new answer put another one there.
  const replaced = useRef<{at: number; was: HeroItem} | null>(null);
  // Its title is on its way out: the focus belongs on the card that takes this place.
  const refocusAt = useRef<number | null>(null);
  const pinned = useMemo(() => {
    // Home was opened on the first card and nobody has touched the remote: what they saw last, on whatever
    // device, stands under the ring, in the view that has the focus.
    const first = (items || [])[0];
    const was = itemsRef.current[0];
    if (first && was && pinShelf === me && lastIdx.current === 0 && focusKey.current !== pinKey(first) && follows?.()) {
      slotKeys.current = handOver(slotKeys.current, keyOf(was, 0), keyOf(first, 0));
      focusKey.current = pinKey(first);
      focusItem.current = first;
      replaced.current = {at: Date.now(), was};
      return {list: items, pin: null, now: first};
    }
    // Continue Watching (the shelf with a ✕) never holds a title its re-read
    // dropped: that title is finished, or its series' card is the next
    // episode now — held, it stood beside its successor (cw-fix, 2026-11-19).
    const pin: Pin<HeroItem> | null =
      pinShelf === me && focusKey.current != null && (!holdsFocus || holdsFocus(rowIndex ?? 0)) ? {key: focusKey.current, index: lastIdx.current, item: onRemove ? undefined : focusItem.current} : null;
    // The title under the ring has left this shelf: the card now in its place is drawn by the view that has the
    // focus. (Any other would leave that view to a card coming in at the far end, and the shelf would follow it.)
    const gone = itemsRef.current[lastIdx.current];
    const at = Math.min(lastIdx.current, (items || []).length - 1);
    const next = onRemove && pinShelf === me && (pin || refocusAt.current != null) ? (items || [])[at] : undefined;
    if (gone && next && !(items || []).some(it => pinKey(it) === pinKey(gone))) {
      slotKeys.current = handOver(slotKeys.current, keyOf(gone, lastIdx.current), keyOf(next, at));
      lastIdx.current = at;
      focusKey.current = pinKey(next);
      focusItem.current = next;
      return {list: items || [], pin, now: next};
    }
    return {list: pinFocused(items || [], pinKey, pin), pin, now: null};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);
  const list = pinned.list;
  itemsRef.current = list;
  useEffect(() => {
    if (pinned.now) onItemFocus?.(pinned.now, rowIndex ?? 0);
    const p = pinned.pin;
    if (!p) return;
    const server = (items || []).findIndex(it => pinKey(it) === p.key);
    // Continue Watching: the focused title left the row (a film finished, the
    // last episode on disk). It is not held (above), so focus goes to the card
    // now at its index — before focus.ts's rescue sends it to the billboard
    // ("BACK takes me to the hero", 2026-10-18), and so the pool's slot is not
    // handed to an entering card under the focus. The refocus effect below
    // (the ✕'s) runs in this same commit.
    if (server < 0 && onRemove) {
      if (!pinned.now) {
        focusKey.current = null;
        focusItem.current = undefined;
      }
      if ((items || []).length && (!holdsFocus || holdsFocus(rowIndex ?? 0))) refocusAt.current = lastIdx.current;
    }
    // (adb logcat -s ReactNativeJS | grep "\[row\] reread") kept=held: the re-read no longer
    // had the title, it is held where focus is (shelfPin.ts); kept=gone: Continue Watching, not held
    console.log(`[row] reread row=${rowIndex ?? 0} card=${p.key} at=${p.index} server=${server} kept=${server >= 0 ? 'yes' : onRemove ? 'gone' : 'held'}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinned]);
  useEffect(
    () => () => {
      if (pinShelf === me) pinShelf = null;
    },
    [me],
  );
  // Remove from Continue Watching (the peek sheet's button): the title is
  // meant to go, so it is no longer held in place (shelfPin.ts) by the re-read
  // that follows — and focus goes to the card that takes its place. The device
  // pass (Mi TV, 2026-10-18) found it nowhere useful: the removed card unmounted
  // under the sheet's hand-back, and Android sent focus to the billboard (JS
  // row) or to a card past the right edge that the native track never slid to.
  const cardEls = useRef(new Map<number, {requestTVFocus?: () => void}>()).current;
  // One ref function per index, made once: `ref` is a prop to the memoised
  // Card, and a new function each render would re-render every card.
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
  const claims = useRef<boolean | undefined>(undefined);
  if (claims.current === undefined) claims.current = !!opens?.();
  useLayoutEffect(() => {
    if (!out) return;
    const go = (index: number) => {
      const el = cardEls.get(index);
      el?.requestTVFocus?.();
      return !!el;
    };
    const first = () => {
      if (go(0)) return;
      setAt(p => ({...p, f: 0, dir: 1, keep: null}));
      setTimeout(() => go(0), REFOCUS_MS); // (it is mounted by then)
    };
    out.current = {first, requestTVFocus: () => void (go(lastIdx.current) || first())};
    return () => {
      out.current = null;
    };
  }, [out, cardEls]);
  const removeCard = useCallback(
    (item: HeroItem) => {
      if (focusKey.current === pinKey(item)) {
        focusKey.current = null;
        focusItem.current = undefined;
        refocusAt.current = lastIdx.current;
      }
      onRemove?.(item);
    },
    [onRemove],
  );
  const dirRef = useRef<Dir>(1);
  // the run of presses this one belongs to (rowWindow.ts runMargins)
  const runRef = useRef<Run | null>(null);
  const focusCard = useCallback(
    (item: HeroItem, index: number) => {
      claims.current = false;
      onItemFocus?.(item, rowIndex ?? 0);
      if (!follows?.()) cardFocused(); // (not as Home opens: its first words are not about a button)
      pinShelf = me;
      focusKey.current = pinKey(item);
      focusItem.current = item;

      if (index !== lastIdx.current) dirRef.current = index > lastIdx.current ? 1 : -1;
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
      // While focus keeps moving nothing mounted is let go (the slide trails a
      // held key by several cards); SETTLE_MS after the last move the window
      // is cut back to what rests on screen.
      // EXCEPT when a card that is on screen is missing: then the window is
      // committed NOW (an urgent update, the next frame), not in a transition
      // that a held key's stream of urgent work can keep postponing — the card
      // used to arrive a press or more late (Mi TV, 2026-10-18).
      const first = shown.current;
      const follow = () =>
        setAt(p => {
          if (p.f === index && p.dir === dir && p.m === m) return p;
          const next = rowWindow(index, dir, count, geom, m);
          return {f: index, dir, m, keep: heldWindow(p.keep || first, next, dir)};
        });
      if (behind) follow();
      else defer(follow);
      if (settle.current) clearTimeout(settle.current);
      settle.current = setTimeout(() => {
        settle.current = null;
        // at rest the plain margins again: the held lead was for the run
        const plain = isLowRam() ? MARGINS_LOW : MARGINS;
        defer(() => setAt(p => (p.keep || (p.m && p.m !== plain) ? {...p, keep: null, m: plain} : p)));
      }, SETTLE_MS);

      // And when the remote rests: the pictures of the cards beyond the
      // window, the way focus was travelling (artPrefetch.ts).
      artIdle('row', () => {
        const w = rowWindow(index, dir, count, geom, m);
        return aheadOf(w, dir, count, limits().row).map(i => prefetchable(list[i], {wide, frame: wide}));
      });
    },
    [onItemFocus, follows, rowIndex, geom, wide, me],
  );

  const window = useMemo(() => list.slice(from, to), [list, from, to]);
  // (removeCard) after the removal's commit, and after the sheet's own
  // hand-back of focus to the card that is gone: the card now at that index
  useEffect(() => {
    const i = refocusAt.current;
    if (i == null) return;
    refocusAt.current = null;
    const at = Math.min(i, list.length - 1);
    if (at < 0) return;
    const t = setTimeout(() => {
      const el = cardEls.get(at);
      if (!el?.requestTVFocus) return;
      el.requestTVFocus();
      console.log(`[row] removed: focus to idx=${at} row=${rowIndex ?? 0}`);
    }, REFOCUS_MS);
    return () => clearTimeout(t);
  }, [list, cardEls, rowIndex]);
  // The slots, and where on the shelf each one stands.
  const slots = useMemo(() => {
    const at = new Map<string, number>();
    list.forEach((it, i) => at.set(keyOf(it, i), i));
    const focusedItem = list[lastIdx.current];
    const next = assignSlots(
      slotKeys.current,
      window.map((it, i) => keyOf(it, from + i)),
      k => {
        const i = at.get(k);
        return i == null ? Infinity : outside(i, from, to);
      },
      focusedItem ? keyOf(focusedItem, lastIdx.current) : null,
    );
    slotKeys.current = next;
    const index = next.map(k => (k == null ? -1 : at.get(k) ?? -1));
    return {items: index.map(i => (i < 0 ? null : list[i])), index};
  }, [list, window, from, to]);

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
          {slots.items.map((item, i) => {
            if (!item) return null;
            const index = slots.index[i];
            return (
              <View
                key={`slot-${i}`}
                // Absolute, so a card entering or leaving the window can never
                // reflow the ones already on screen — with a flex row, mounting
                // a card at the front would shove every other card sideways
                // underneath the focus.
                style={[styles.slot, {left: geom.contentLeft + index * geom.step}]}>
                <Card
                  item={item}
                  index={index}
                  ref={refFor(index)}
                  onPress={press}
                  hasTVPreferredFocus={claims.current && index === 0}
                  onFocus={focusCard}
                  wide={wide}
                  frame={wide}
                  onRemove={onRemove ? removeCard : undefined}
                  caption={caption}
                  // Nothing sits to the left of card 0, so LEFT from it belongs
                  // to the nav rail. trapFocusLeft below stops the platform
                  // moving focus; NavRail's own handler answers the press.
                  edgeLeft={index === 0}
                />
              </View>
            );
          })}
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
