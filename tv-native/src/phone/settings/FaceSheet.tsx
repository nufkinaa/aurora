// "Name and face": your name, and one of the faces on a colour, or a picture of you.
import React, {useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Profile} from '../../api';
import Btn, {Stack} from '../ui/Btn';
import Face from '../ui/Face';
import Field from '../ui/Field';
import Sheet, {CloseBtn, useCloseSheet} from '../ui/Sheet';
import Tap from '../ui/Tap';
import {colors, radius, type} from '../theme';
import {closeOverlay} from '../../overlay';
import {pickPhoto, said, saveFace} from './server';

const FACES = [
  '🍿', '🎬', '🦊', '🐼', '🚀', '🌵', '🦖', '👾', '🐳', '🌙', '⚡', '🔥', '🐱', '🐶', '🦉', '🐸', '🦄', '🐧',
  '🍕', '🍩', '☕', '🌈', '🎧', '🎮', '🏀', '⚽', '🌊', '🍁', '🎃', '❄️', '💜', '🛸', '🧠', '🕶️', '👑', '🧸',
];
const COLOURS = [['#e05f2c', 'Orange'], ['#8b7bff', 'Violet'], ['#2c9fe0', 'Blue'], ['#38b26c', 'Green'], ['#d94f8a', 'Pink'], ['#e0b52c', 'Yellow'], ['#7a5cd6', 'Purple'], ['#4ec3c9', 'Teal']];

export default function FaceSheet({me}: {me: Profile}) {
  const [name, setName] = useState(me.name);
  const [avatar, setAvatar] = useState(me.avatar);
  const [color, setColor] = useState(me.color);
  const [photo, setPhoto] = useState(me.avatarImage || null);
  const [had, setHad] = useState(!!me.avatarImage);
  const [bad, setBad] = useState('');
  const [busy, setBusy] = useState<'photo' | 'save' | null>(null);
  const face = (f: string) => {
    setAvatar(f);
    setPhoto(null);
  };
  const pick = async () => {
    setBusy('photo');
    setBad('');
    try {
      const got = await pickPhoto(me.id);
      if (got) {
        setPhoto(got);
        setHad(true);
      }
    } catch (e) {
      setBad((e as Error)?.message || "Couldn't use that picture. Try another.");
    }
    setBusy(null);
  };
  return (
    <Sheet
      title="Name and face"
      onClose={closeOverlay}
      footer={
        <Stack>
          <Save busy={busy === 'save'} disabled={!name.trim() || busy === 'photo'} onSave={() => (setBusy('save'), saveFace(me.id, {name: name.trim(), avatar, color}, had && !photo))} onBad={e => (setBusy(null), setBad(said(e)))} />
          <CloseBtn label="Cancel" />
        </Stack>
      }>
      <View style={s.top}>
        <Face who={{name, avatar, color, avatarImage: photo}} size={96} />
        <View style={s.side}>
          <Field value={name} onChangeText={setName} maxLength={24} accessibilityLabel="Name" autoCorrect={false} returnKeyType="done" />
          <View style={s.photo}>
            <Btn small label="Use a photo" uiId="settings.face.photo" busy={busy === 'photo'} onPress={pick} />
            {photo ? <Btn small quiet label="Use a face instead" onPress={() => setPhoto(null)} /> : null}
          </View>
        </View>
      </View>
      <View style={s.faces} accessibilityRole="radiogroup" accessibilityLabel="Face">
        {FACES.map(f => {
          const on = !photo && f === avatar;
          return (
            <Tap key={f} hitSlop={0} accessibilityRole="radio" accessibilityLabel={f} accessibilityState={{checked: on}} onPress={() => face(f)} style={[s.face, on && s.on]}>
              <Text style={s.emoji} allowFontScaling={false}>
                {f}
              </Text>
            </Tap>
          );
        })}
      </View>
      {photo ? null : (
        <View style={s.colours} accessibilityRole="radiogroup" accessibilityLabel="Colour">
          {COLOURS.map(([c, word]) => (
            <Tap key={c} hitSlop={5} accessibilityRole="radio" accessibilityLabel={word} accessibilityState={{checked: c === color}} onPress={() => setColor(c)} style={[s.colour, {backgroundColor: c}, c === color && s.ring]} />
          ))}
        </View>
      )}
      <Text style={[type.small, s.bad]} accessibilityLiveRegion="polite">
        {bad}
      </Text>
    </Sheet>
  );
}

/** The white button of a sheet that goes away once it worked. */
export function Save({label = 'Save', busy, disabled, uiId = 'settings.face.save', onSave, onBad}: {label?: string; busy: boolean; disabled?: boolean; uiId?: string; onSave: () => Promise<unknown>; onBad: (e: unknown) => void}) {
  const close = useCloseSheet();
  return <Btn primary label={label} uiId={uiId} busy={busy} disabled={disabled} onPress={() => onSave().then(() => close(), onBad)} />;
}

const s = StyleSheet.create({
  top: {flexDirection: 'row', alignItems: 'center', gap: 20, marginTop: 10, marginBottom: 22},
  side: {flex: 1, gap: 10},
  photo: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
  faces: {flexDirection: 'row', flexWrap: 'wrap'},
  // (six in a row, and the colours under them without scrolling)
  face: {width: '16.66%', height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radius.button, borderWidth: 2, borderColor: 'transparent'},
  on: {backgroundColor: colors.fillStrong, borderColor: colors.text},
  emoji: {fontSize: 26, lineHeight: 35},
  colours: {flexDirection: 'row', gap: 10, marginTop: 20, marginHorizontal: 5},
  colour: {flex: 1, maxWidth: 36, aspectRatio: 1, borderRadius: radius.small},
  ring: {outlineWidth: 2, outlineColor: colors.text, outlineOffset: 3},
  bad: {minHeight: 24, marginTop: 8, color: colors.bad},
});
