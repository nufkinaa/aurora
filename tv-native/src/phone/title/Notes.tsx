// Two lines that may stand under a title's picture: who here recommended it, and which film of a series it is.
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {closeOverlay, openPanel} from '../../overlay';
import {fromLine, iso, ltr, notesShown} from '../../householdRecs';
import type {Series} from '../../title/around';
import type {HeroItem} from '../../api';
import Btn from '../ui/Btn';
import Icon from '../ui/Icon';
import Line from '../ui/Line';
import Sheet, {useCloseSheet} from '../ui/Sheet';
import Tap from '../ui/Tap';
import {colors, space, type} from '../theme';

export function FromThem({from, onHide}: {from: {name: string; note?: string | null}[]; onHide: () => void}) {
  const notes = from.length > 1 ? notesShown(from) : from[0].note ? [ltr(`\u201c${iso(from[0].note)}\u201d`)] : [];
  return (
    <View style={[s.note, s.from]}>
      <Icon name="recommend" size={21} color={colors.accent} />
      <View style={s.words}>
        <Text style={type.name}>{ltr(fromLine(from.map(f => f.name)))}</Text>
        {notes.map(n => (
          <Text key={n} style={type.body}>
            {n}
          </Text>
        ))}
      </View>
      <Btn small quiet label="Not for me" uiId="detail.hh.dismiss" onPress={onHide} />
    </View>
  );
}

/** "Second of three. Before this: Before Sunrise" */
export function SeriesNote({series, onPress}: {series: Series; onPress: () => void}) {
  return (
    <Tap flat uiId="detail.franchise" hitSlop={0} onPress={onPress} accessibilityRole="button" accessibilityLabel={`${series.title}. ${series.name}`} style={s.note}>
      <Icon name="film" size={21} color={colors.accent} />
      <Text style={[type.name, s.words, s.series]} numberOfLines={2}>
        {series.title}
      </Text>
      <Icon name="chevronRight" size={18} color={colors.textFaint} />
    </Tap>
  );
}

/** The films of a series that has no page of its own. */
export const openFilms = (series: Series, mine: string | null, onOpen: (i: HeroItem) => void) =>
  openPanel(
    <Sheet title={series.name} onClose={closeOverlay}>
      <Films films={series.films} mine={mine} onOpen={onOpen} />
    </Sheet>,
  );
function Films({films, mine, onOpen}: {films: HeroItem[]; mine: string | null; onOpen: (i: HeroItem) => void}) {
  const close = useCloseSheet();
  return films.map((f, i) => {
    const own = f.imdbId === mine;
    return <Line key={f.imdbId} label={f.title} value={own ? 'This one' : String(f.year || '')} last={i === films.length - 1} uiId="detail.franchise" onPress={() => close(own ? undefined : () => onOpen(f))} />;
  });
}

const s = StyleSheet.create({
  note: {minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: space.page, marginBottom: 22, borderBottomWidth: 1, borderBottomColor: colors.line},
  from: {paddingVertical: 12},
  words: {flex: 1, minWidth: 0},
  series: {color: colors.textDim, fontSize: 15.6, lineHeight: 22, paddingVertical: 12},
});
