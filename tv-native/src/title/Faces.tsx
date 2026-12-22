// The faces under a title: who is in it.
import React, {useCallback} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import Face from '../components/Face';
import Focusable from '../components/Focusable';
import {PersonSheet} from '../components/People';
import {styles as shelf} from '../components/Row';
import Strip, {CardProps} from '../components/Strip';
import type {XrayPerson} from '../api';
import {closeOverlay, openPanel} from '../overlay';
import theme from '../theme';
import type {Title} from './data';

const {colors, spacing} = theme;
// (under the picture there is room for a face, a name on two lines and the part, to the last dp)
const FACE = 74;
const CELL = 112;
// The words are narrower than the column: two names beside each other never read as one.
const WORDS = CELL - 6;
const longWord = (name: string) => /\S{13}/.test(name);
const nameOf = (p: XrayPerson) => p.name;

const Actor = React.memo(function Actor({p, of, type, index, ref, focus, onFocus}: CardProps & {p: XrayPerson; of: string | null; type: 'movie' | 'series'}) {
  return (
    <View style={styles.cell}>
      <Focusable
        uiId="detail.xray"
        round
        light
        scaleTo={1.03}
        ref={ref}
        hasTVPreferredFocus={focus}
        edgeLeft={!index}
        accessibilityLabel={[p.name, p.role].filter(Boolean).join(', ')}
        onPress={() => openPanel(<PersonSheet who={p} of={of} type={type} onClose={closeOverlay} />)}
        onFocusChange={f => f && onFocus(index)}
        style={styles.face}>
        <Face name={p.name} uri={p.photo} size={FACE} />
      </Focusable>
      <Text style={[styles.name, longWord(p.name) && styles.longName]} numberOfLines={2}>
        {p.name}
      </Text>
      {p.role ? (
        <Text style={styles.role} numberOfLines={1}>
          {p.role}
        </Text>
      ) : null}
    </View>
  );
});

export function People({people, t, onFocus}: {people: XrayPerson[]; t: Title; onFocus: () => void}) {
  const {imdbId, isShow} = t;
  const render = useCallback((p: XrayPerson, c: CardProps) => <Actor p={p} of={imdbId} type={isShow ? 'series' : 'movie'} {...c} />, [imdbId, isShow]);
  return (
    <View style={shelf.row}>
      <Text style={shelf.title}>Who is in it</Text>
      <Strip items={people} keyOf={nameOf} render={render} cardW={CELL} cardH={FACE + 68} gap={spacing.md} onFocus={onFocus} />
    </View>
  );
}

const styles = StyleSheet.create({
  cell: {width: CELL},
  face: {width: FACE, height: FACE, borderRadius: FACE / 2, borderWidth: 0},
  name: {width: WORDS, color: colors.text, fontSize: 15, lineHeight: 19, fontWeight: '600', marginTop: 10},
  // ("Schwarzenegger" is whole)
  longName: {width: CELL + 3, fontSize: 14},
  role: {width: WORDS, color: colors.textDim, fontSize: 14, lineHeight: 18, marginTop: 1},
});
