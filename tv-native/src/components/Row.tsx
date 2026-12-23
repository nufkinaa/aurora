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
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {View, Text, StyleSheet, TVFocusGuideView} from 'react-native';
import Card, {CARD_W, CARD_H, FRAME_W, FRAME_H} from './Card';
import {HeroItem} from '../api';
import {cardFocused} from '../holdHint';
import {defer} from '../motion';
import {aheadOf, At, Dir, MARGINS, MARGINS_LOW, mostSlid, mountedAt, moved, nextRun, RowGeom, Run, runMargins, visibleRange} from '../rowWindow';
import {prefetchable} from '../cardArt';
import {ROW_GAP} from '../homeLayout';
import {artIdle, limits} from '../artPrefetch';
import {isLowRam} from '../perfTier';
import {assignSlots} from '../shelfPool';
import {pinFocused, Pin} from '../shelfPin';
import AuroraRow from '../specs/AuroraRowNativeComponent';
import theme, {useTvMetrics} from '../theme';

const {colors, fontSize, spacing, CLEARANCE, CANCEL} = theme;

// Cards to the LEFT of the focused one once the row slides: one, so the row
// reads as a strip with something behind you.
const LEAD = 1;

// What identifies a card on the shelf (shelfPool.ts).
const keyOf = (item: HeroItem, index: number) => item.id || item.imdbId || `${item.title}-${index}`;
// The same identity without the index, for shelfPin.ts (a title that moved
// must still be found).
// (Continue Watching's cards by their series: homeMerge.ts itemKey)
const pinKey = (item: HeroItem) => item.seriesKey || item.id || item.imdbId || item.title;
// The shelf that last had a card focused (Row is Home's alone): the one whose
// focused title is held in place when its items are re-read (shelfPin.ts).
let pinShelf: object | null = null;
// After a removal: past the sheet's close and its hand-back of focus, inside
// focus.ts's 120 ms rescue (which then finds focus taken and does nothing).
const REFOCUS_MS = 60;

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
}: {
  title: string;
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
  // Where focus is and which way it is travelling: what the window is derived from.
  const [at, setAt] = useState<At>(null);
  const {from, to} = mountedAt(at, n, geom);
  // What is committed, for the check below.
  const shown = useRef({from, to});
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
  const pinned = useMemo(() => {
    // Continue Watching (the shelf with a ✕) never holds a title its re-read
    // dropped: that title is finished, or its series' card is the next
    // episode now — held, it stood beside its successor (cw-fix, 2026-11-19).
    const pin: Pin<HeroItem> | null =
      pinShelf === me && focusKey.current != null ? {key: focusKey.current, index: lastIdx.current, item: onRemove ? undefined : focusItem.current} : null;
    return {list: pinFocused(items || [], pinKey, pin), pin};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);
  const list = pinned.list;
  useEffect(() => {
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
      focusKey.current = null;
      focusItem.current = undefined;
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
  const refocusAt = useRef<number | null>(null);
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
  // Read through a ref: `items` in focusCard's deps would hand every card a
  // new onFocus (and a re-render) each time Home's data is replaced.
  const itemsRef = useRef(list);
  itemsRef.current = list;
  const dirRef = useRef<Dir>(1);
  // the run of presses this one belongs to (rowWindow.ts runMargins)
  const runRef = useRef<Run | null>(null);
  const focusCard = useCallback(
    (item: HeroItem, index: number) => {
      onItemFocus?.(item, rowIndex ?? 0);
      cardFocused();
      pinShelf = me;
      focusKey.current = pinKey(item);
      focusItem.current = item;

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
    [onItemFocus, rowIndex, geom, wide, me],
  );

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
  // The slots: which title each one shows, and where on the shelf.
  const slotKeys = useRef<(string | null)[]>([]);
  const slots = useMemo(() => {
    const keys = list.map(keyOf);
    slotKeys.current = assignSlots(slotKeys.current, keys.slice(from, to), keys[lastIdx.current]);
    const where = new Map(keys.map((k, i) => [k, i]));
    return slotKeys.current.map(k => (k == null ? -1 : where.get(k) ?? -1));
  }, [list, from, to]);

  if (!items || items.length === 0) return null;
  return (
    <View style={styles.row}>
      <Text style={styles.title}>{title}</Text>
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
                ref={refFor(index)}
                onPress={onSelect}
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
