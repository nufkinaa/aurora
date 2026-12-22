// "Name and face": your name, and one of the faces on a colour, or a picture of you.
import React, {useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Profile} from '../../api';
import {characterOf} from '../../character';
import {FACES} from '../../faceList';
import Btn, {Stack} from '../ui/Btn';
import Face from '../ui/Face';
import Field from '../ui/Field';
import Sheet, {CloseBtn, useCloseSheet} from '../ui/Sheet';
import Tap from '../ui/Tap';
import {colors, radius, type} from '../theme';
import {closeOverlay} from '../../overlay';
import {saveFace} from '../../faceSave';
import {pickPhoto, said} from './server';

const GAP = 11;
const COLOURS = [['#e05f2c', 'Orange'], ['#8b7bff', 'Violet'], ['#2c9fe0', 'Blue'], ['#38b26c', 'Green'], ['#d94f8a', 'Pink'], ['#e0b52c', 'Yellow'], ['#7a5cd6', 'Purple'], ['#4ec3c9', 'Teal']];

export default function FaceSheet({me}: {me: Profile}) {
  const [name, setName] = useState(me.name);
  const [avatar, setAvatar] = useState(me.avatar);
  const [color, setColor] = useState(me.color);
  const [photo, setPhoto] = useState(me.avatarImage || null);
  const [had, setHad] = useState(!!me.avatarImage);
  const [bad, setBad] = useState('');
  const [busy, setBusy] = useState<'photo' | 'save' | null>(null);
  // (a character brings the colour it was drawn for, until one is chosen here)
  const [ownColour, setOwnColour] = useState(false);
  const mine = photo ? null : characterOf(avatar);
  // (whole rows from edge to edge, six of them on a phone)
  const [wide, setWide] = useState(0);
  const across = Math.max(5, Math.floor((wide + GAP) / (46 + GAP)));
  const face = Math.floor((wide - GAP * (across - 1)) / across);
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
        <Face who={{name, avatar, color, avatarImage: photo}} size={104} alive />
        <View style={s.side}>
          <Field value={name} onChangeText={setName} maxLength={24} accessibilityLabel="Name" autoCorrect={false} returnKeyType="done" />
          <View style={s.photo}>
            <Btn small label="Use a photo" uiId="settings.face.photo" busy={busy === 'photo'} onPress={pick} />
            {photo ? <Btn small quiet label="Use a face instead" onPress={() => setPhoto(null)} /> : null}
          </View>
        </View>
      </View>
      {photo ? null : (
        <View style={s.colours} accessibilityRole="radiogroup" accessibilityLabel="Colour">
          {COLOURS.map(([c, word]) => (
            <Tap key={c} hitSlop={5} accessibilityRole="radio" accessibilityLabel={word} accessibilityState={{checked: c === color}} onPress={() => (setColor(c), setOwnColour(true))} style={[s.colour, {backgroundColor: c}, c === color && s.ring]} />
          ))}
        </View>
      )}
      <View style={s.faces} onLayout={e => setWide(e.nativeEvent.layout.width)} accessibilityRole="radiogroup" accessibilityLabel="Face">
        {FACES.filter(f => wide > 0 && !(f.grown && me.kids)).map(f => (
          <Tap
            key={f.id}
            hitSlop={0}
            accessibilityRole="radio"
            accessibilityLabel={`${f.says}, ${f.look}`}
            accessibilityState={{checked: f === mine}}
            onPress={() => {
              setAvatar(f.id);
              if (!ownColour) setColor(f.colour);
              setPhoto(null);
            }}
            style={[{borderRadius: face / 3.6}, f === mine && s.ring]}>
            <Face who={{avatar: f.id, color: f === mine ? color : f.colour}} size={face} />
          </Tap>
        ))}
      </View>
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
  faces: {flexDirection: 'row', flexWrap: 'wrap', gap: GAP, marginHorizontal: 5},
  colours: {flexDirection: 'row', gap: 10, marginBottom: 24, marginHorizontal: 5},
  colour: {flex: 1, maxWidth: 36, aspectRatio: 1, borderRadius: radius.small},
  ring: {outlineWidth: 2, outlineColor: colors.text, outlineOffset: 3},
  bad: {minHeight: 24, marginTop: 8, color: colors.bad},
});
