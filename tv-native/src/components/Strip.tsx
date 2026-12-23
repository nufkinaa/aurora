// A shelf of something other than posters: faces, episodes. The same native track as Row's
// (AuroraRowView.kt), so it slides in the same frame as the ring. Cards are placed by their index and sit
// in recycled slots; those that can be on screen are mounted, and a few more the way focus travels.
import React, {useCallback, useImperativeHandle, useMemo, useRef, useState} from 'react';
import {TVFocusGuideView, View} from 'react-native';
import {styles} from './Row';
import {defer} from '../motion';
import {isLowRam} from '../perfTier';
import {At, Dir, MARGINS, MARGINS_LOW, mostSlid, mountedAt, moved, RowGeom, visibleRange} from '../rowWindow';
import {assignSlots} from '../shelfPool';
import AuroraRow from '../specs/AuroraRowNativeComponent';
import theme, {useTvMetrics} from '../theme';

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
  const {width} = useTvMetrics();
  const n = items.length;
  const geom: RowGeom = useMemo(() => ({step: cardW + gap, cardW, contentLeft: theme.spacing.contentLeft, right: theme.spacing.pageX, viewportW: width, lead: LEAD}), [cardW, gap, width]);
  const [place, setPlace] = useState<At>(null);
  const {from, to} = mountedAt(place, n, geom);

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
      const follow = () => setPlace(p => moved(p, index, dir, isLowRam() ? MARGINS_LOW : MARGINS, count.current, geom));
      if (see.first < mounted.current.from || see.last >= mounted.current.to) follow();
      else defer(follow);
    },
    [geom, onFocus],
  );

  // ---- the slots ----
  const held = useRef<(string | null)[]>([]);
  const slots = useMemo(() => {
    const keys = items.map(keyOf);
    held.current = assignSlots(held.current, keys.slice(from, to), keys[at.current]);
    const where = new Map(keys.map((k, i) => [k, i]));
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
        if (aim && index === aim) setTarget(el as Focus | null);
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
    </TVFocusGuideView>
  );
}
