// The months of the calendar, side by side: a finger draws the next one in. Every day has its number and
// the poster of what comes out on it.
import React, {memo, useCallback, useEffect, useMemo, useRef} from 'react';
import {FlatList, StyleSheet, Text, View} from 'react-native';
import Pic from './Pic';
import Tap from './Tap';
import {Calendar, CalendarCell, CalendarGrid as Grid, cellLabel, cellOf, monthKeys, monthWeeks} from '../../calendar';
import {colors, radius, space} from '../theme';
import {useSides} from './sides';

const CELL_H = 80;
const ROW_H = CELL_H + 3; // its hairline, and a point of air above and below
const PIC_H = 49;
const PIC_W = 33;
const SIDE = space.page - 8;

type Props = {
  cal: Calendar & {grid: Grid};
  month: string;
  pick: string;
  onDay: (key: string) => void;
  /** a finger drew this month in */
  onMonth: (month: string) => void;
};

export default function CalendarGrid({cal, month, pick, onDay, onMonth}: Props) {
  const {width} = useSides();
  const months = useMemo(() => monthKeys(cal.grid), [cal.grid]);
  const at = Math.max(0, months.indexOf(month));
  const list = useRef<FlatList<string>>(null);
  const showing = useRef(at);
  useEffect(() => {
    if (showing.current === at) return;
    // (from an arrow or a day of another month)
    list.current?.scrollToIndex({index: at, animated: Math.abs(at - showing.current) === 1});
    showing.current = at;
  }, [at]);
  const render = useCallback(({item}: {item: string}) => <Month cal={cal} month={item} pick={pick} width={width} onDay={onDay} />, [cal, pick, width, onDay]);
  const rows = monthWeeks(month, cal.grid.weekStart).length;
  return (
    <View>
      <View style={s.week} importantForAccessibility="no-hide-descendants">
        {cal.grid.weekdays.map((w, i) => (
          <Text key={i} style={s.weekday} allowFontScaling={false}>
            {w.narrow}
          </Text>
        ))}
      </View>
      <FlatList
        key={width}
        ref={list}
        horizontal
        pagingEnabled
        data={months}
        keyExtractor={m => m}
        renderItem={render}
        getItemLayout={(_, index) => ({length: width, offset: width * index, index})}
        initialScrollIndex={at}
        initialNumToRender={1}
        maxToRenderPerBatch={1}
        windowSize={3}
        showsHorizontalScrollIndicator={false}
        overScrollMode="never"
        onMomentumScrollEnd={e => {
          const n = Math.round(e.nativeEvent.contentOffset.x / width);
          if (n === showing.current || !months[n]) return;
          showing.current = n;
          onMonth(months[n]);
        }}
        style={{height: rows * ROW_H}}
      />
    </View>
  );
}

type MonthProps = {cal: Props['cal']; month: string; pick: string; width: number; onDay: (key: string) => void};
const Month = memo(
  function Month({cal, month, pick, width, onDay}: MonthProps) {
    const {grid, today} = cal;
    return (
      <View style={[s.month, {width}]}>
        {monthWeeks(month, grid.weekStart).map(w => (
          <View key={w[0]} style={s.row}>
            {w.map(key => {
              const c = cellOf(grid, key, month, today);
              return <Day key={key} c={c} chosen={key === pick} label={cellLabel(cal, c)} there={!!grid.byDay[key]} onPress={onDay} />;
            })}
          </View>
        ))}
      </View>
    );
  },
  // (another day chosen: only the months that hold the old or the new one)
  (a, b) => a.cal === b.cal && a.month === b.month && a.width === b.width && a.onDay === b.onDay && (a.pick === b.pick || !(near(a.pick, a.month) || near(b.pick, b.month))),
);
const near = (day: string, month: string) => Math.abs(Date.parse(day) - Date.parse(`${month}-15`)) < 25 * 864e5;

const Day = memo(function Day({c, chosen, there, label, onPress}: {c: CalendarCell; chosen: boolean; there: boolean; label: string; onPress: (key: string) => void}) {
  const first = c.items[0];
  const more = c.items.length - 1;
  return (
    <Tap
      uiId="calendar.day"
      give={0.94}
      hitSlop={0}
      disabled={!there}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{selected: chosen}}
      onPress={() => onPress(c.key)}
      style={[s.day, chosen && s.chosen, !c.inMonth && s.other]}>
      <View style={s.head}>
        <View style={c.today && s.today}>
          <Text style={[s.num, (c.past || !c.inMonth) && s.quiet, c.today && s.numToday]} allowFontScaling={false}>
            {c.n}
          </Text>
        </View>
        {more > 0 ? (
          <Text style={s.more} allowFontScaling={false}>
            +{more}
          </Text>
        ) : null}
      </View>
      {first ? (
        <View style={[s.pic, c.past && s.past]}>
          <Pic from={[first.poster, first.item?.cover]} width={PIC_W} radius={7} />
        </View>
      ) : null}
    </Tap>
  );
});

const s = StyleSheet.create({
  week: {flexDirection: 'row', paddingHorizontal: SIDE, paddingBottom: 8},
  weekday: {flex: 1, textAlign: 'center', color: colors.textFaint, fontSize: 14.1, lineHeight: 19, fontWeight: '600'},
  month: {paddingHorizontal: SIDE},
  row: {height: ROW_H, flexDirection: 'row', borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 1},
  day: {flex: 1, height: CELL_H, marginHorizontal: 1, paddingTop: 3, alignItems: 'center', gap: 2, borderRadius: radius.picture},
  chosen: {backgroundColor: colors.fillStrong},
  other: {opacity: 0.45},
  head: {height: 23, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3},
  num: {color: colors.textDim, fontSize: 14.7, lineHeight: 20, fontWeight: '600', textAlign: 'center'},
  quiet: {color: colors.textFaint},
  today: {minWidth: 23, height: 23, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary},
  numToday: {color: colors.onPrimary, fontWeight: '700'},
  more: {color: colors.textFaint, fontSize: 12.5, lineHeight: 17, fontWeight: '600'},
  pic: {width: PIC_W, height: PIC_H, borderRadius: 7, backgroundColor: colors.picture},
  past: {opacity: 0.5},
});
