// "Coming up" on My List: the next days, each with what it brings. OK on the heading opens the calendar.
import React from 'react';
import {ScrollView, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import Focusable from './Focusable';
import Icon from './Icon';
import TitleLine, {lineH} from './TitleLine';
import type {CalendarEntry} from '../calendar';
import {SoonDay, soonWhat} from '../listOrder';
import theme from '../theme';

const {colors, fontSize, spacing} = theme;
// the heading, a day's name, its titles, the air over the grid
export const SOON_H = 42 + 6 + 26 + lineH(60) + 22;

export default function Soon({days, onOpen, onCalendar, onFocusChange}: {days: SoonDay[]; onOpen: (e: CalendarEntry) => void; onCalendar: () => void; onFocusChange: (focused: boolean) => void}) {
  return (
    <View style={styles.band}>
      <Focusable
        noScale
        edgeLeft
        uiId="mylist.calendar"
        accessibilityLabel="Coming up, open the calendar"
        onPress={onCalendar}
        style={styles.heading}
        invert={ink => (
          <>
            <Text style={[styles.headingText, {color: ink}]}>Coming up</Text>
            <Icon name="arrow" size={18} color={ink} />
          </>
        )}
      />
      <TVFocusGuideView trapFocusLeft trapFocusRight>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.days}>
          {days.map((d, n) => (
            <View key={d.day}>
              <Text style={[styles.day, d.label === 'Today' && styles.today]} numberOfLines={1}>
                {d.label}
              </Text>
              <View style={styles.titles}>
                {d.items.map((e, i) => (
                  <TitleLine
                    key={e.key}
                    width={226}
                    title={e.title}
                    sub={soonWhat(e)}
                    poster={e.poster || e.item?.cover}
                    edgeLeft={!n && !i}
                    label={`${d.label}: ${e.title}, ${soonWhat(e)}`}
                    uiId="calendar.open"
                    onPress={() => onOpen(e)}
                    onFocusChange={onFocusChange}
                  />
                ))}
              </View>
            </View>
          ))}
        </ScrollView>
      </TVFocusGuideView>
    </View>
  );
}

const styles = StyleSheet.create({
  band: {height: SOON_H},
  heading: {alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, height: 42, marginBottom: 6, marginLeft: spacing.contentLeft - 13, paddingHorizontal: 13 - theme.focus.borderWidth, borderRadius: 13},
  headingText: {fontSize: fontSize.row, lineHeight: 26, fontWeight: '700', letterSpacing: -0.3},
  days: {gap: 18, paddingLeft: spacing.contentLeft - 6, paddingRight: spacing.pageX},
  day: {height: 26, paddingLeft: 6, color: colors.textDim, fontSize: 15, lineHeight: 22, fontWeight: '600'},
  today: {color: colors.text},
  titles: {flexDirection: 'row', gap: 6},
});
