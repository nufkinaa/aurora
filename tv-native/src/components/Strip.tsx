// A shelf of something other than posters: faces, episodes. The same native track as Row's
// (AuroraRowView.kt), so it slides in the same frame as the ring. Cards are placed by their index and sit
// in recycled slots; those that can be on screen are mounted, and a few more the way focus travels.
import React, {useCallback, useImperativeHandle, useMemo, useRef, useState} from 'react';
import {Image, TVFocusGuideView, useWindowDimensions, View} from 'react-native';
import {styles} from './Row';
import {defer} from '../motion';
import {isLowRam} from '../perfTier';
import {Dir, heldWindow, mostSlid, restWindow, RowGeom, rowWindow, visibleRange} from '../rowWindow';
import {assignSlots, outside} from '../shelfPool';
import AuroraRow from '../specs/AuroraRowNativeComponent';
import theme from '../theme';

const ROW_FADE = require('../assets/row-fade.png');
const LEAD = 1; // cards left of the focused one once the strip has slid
type Focus = {requestTVFocus?: () => void};
export type StripApi = {focus: () => void};
/** What a card is given: `ref` and `focus` for its Focusable, `onFocus` to be called with its index. */
export type CardProps = {index: number; ref: (el: unknown) => void; focus: boolean; onFocus: (index: number) => void};

export default function Strip<T>({
  items,
  keyOf,
  render,
  cardW,
  cardH,
  gap = theme.spacing.md,
  aim = 0,
  claim,
  onFocus,
  api,
}: {
  items: T[];
  keyOf: (item: T) => string;
  render: (item: T, p: CardProps) => React.ReactElement;
  cardW: number;
  cardH: number;
  gap?: number;
  // The card focus comes to first (0 or 1: one that shows before the strip has slid).
  aim?: number;
  // The first card takes focus as it appears.
  claim?: boolean;
  // Focus came to a card. Must not change, or every card is drawn again.
  onFocus?: (index: number) => void;
  api?: React.Ref<StripApi>;
}) {
  const {width} = useWindowDimensions();
  const n = items.length;
  const geom: RowGeom = useMemo(() => ({step: cardW + gap, cardW, contentLeft: theme.spacing.contentLeft, right: theme.spacing.pageX, viewportW: width, lead: LEAD}), [cardW, gap, width]);
  const [win, setWin] = useState<{from: number; to: number} | null>(null);
  const {from, to} = win ? {from: Math.min(win.from, n), to: Math.min(win.to, n)} : restWindow(n, geom);

  // ---- where focus is ----
  const at = useRef(-1);
  const count = useRef(n);
  count.current = n;
  const mounted = useRef({from, to});
  mounted.current = {from, to};
  const [been, setBeen] = useState(false);
  const came = useCallback(
    (index: number) => {
      onFocus?.(index);
      setBeen(true);
      const dir: Dir = index < at.current ? -1 : 1;
      at.current = index;
      const see = visibleRange(index, count.current, geom);
      const was = mounted.current;
      const follow = () => setWin(p => heldWindow(p || was, rowWindow(index, dir, count.current, geom), dir, isLowRam() ? 9 : 12));
      if (see.first < was.from || see.last >= was.to) follow();
      else defer(follow);
    },
    [geom, onFocus],
  );

  // ---- the slots ----
  const held = useRef<(string | null)[]>([]);
  const slots = useMemo(() => {
    const where = new Map(items.map((it, i) => [keyOf(it), i]));
    const on = items[at.current];
    held.current = assignSlots(
      held.current,
      items.slice(from, to).map(keyOf),
      k => {
        const i = where.get(k);
        return i == null ? Infinity : outside(i, from, to);
      },
      on ? keyOf(on) : null,
    );
    return held.current.map(k => (k == null ? -1 : where.get(k) ?? -1));
  }, [items, keyOf, from, to]);

  // ---- where focus comes in: at `aim` the first time, later where it was ----
  const cards = useRef(new Map<number, Focus>()).current;
  const refs = useRef(new Map<number, (el: unknown) => void>()).current;
  const [target, setTarget] = useState<Focus | null>(null);
  const refOf = (index: number) => {
    let fn = refs.get(index);
    if (!fn) {
      fn = el => {
        if (el) cards.set(index, el as Focus);
        else cards.delete(index);
        if (index === aim) setTarget(el as Focus | null);
      };
      refs.set(index, fn);
    }
    return fn;
  };
  const first = useMemo(() => (aim && !been && target ? [target as never] : []), [aim, been, target]); // (empty: undefined would keep the last)
  useImperativeHandle(api, () => ({focus: () => cards.get(at.current < 0 ? aim : at.current)?.requestTVFocus?.()}), [aim, cards]);

  return (
    // (at its ends a press must not jump to a card of another shelf)
    <TVFocusGuideView autoFocus trapFocusLeft trapFocusRight destinations={first} style={styles.viewport}>
      <AuroraRow style={[styles.track, {height: cardH}]} step={geom.step} lead={LEAD} contentLeft={geom.contentLeft} count={n} most={mostSlid(n, geom)}>
        {slots.map((index, slot) =>
          index < 0 ? null : (
            <View key={`slot-${slot}`} style={[styles.slot, {left: geom.contentLeft + index * geom.step}]}>
              {render(items[index], {index, ref: refOf(index), focus: !!claim && !index, onFocus: came})}
            </View>
          ),
        )}
      </AuroraRow>
      <View style={styles.fade} pointerEvents="none">
        <Image source={ROW_FADE} style={styles.fadeImg} resizeMode="stretch" fadeDuration={0} />
      </View>
    </TVFocusGuideView>
  );
}
