// "Name and face": your name, and one of the faces on a colour, or a picture of you. The faces are sorted by
// mood, a word for each.
import React, {useRef, useState} from 'react';
import {FlatList, StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import {Profile} from '../../api';
import {characterOf} from '../../character';
import {inMood, moodsOf, offeredTo} from '../../faceMoods';
import Btn, {Stack} from '../ui/Btn';
import Face from '../ui/Face';
import Field from '../ui/Field';
import Sheet, {CloseBtn, PAD, useCloseSheet, useSheetRoom} from '../ui/Sheet';
import Tap from '../ui/Tap';
import Words from '../ui/Words';
import {colors, radius, space, type} from '../theme';
import {closeOverlay} from '../../overlay';
import {saveFace} from '../../faceSave';
import {pickPhoto, said} from './server';

const GAP = 11;
const ENDS = {paddingTop: GAP, paddingBottom: 18};
// From this height on the name, the colours and the words stay, and only the faces scroll.
const TALL = 700;
// (what stands over and under the faces then takes at least this)
const REST = 400;
const FADE = {start: ENDS.paddingTop, end: ENDS.paddingBottom};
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
  const [offered] = useState(() => offeredTo(!!me.kids));
  // (whole rows from edge to edge, six of them on a phone)
  const room = useSheetRoom();
  const across = Math.max(5, Math.floor((room + GAP) / (46 + GAP)));
  const face = Math.floor((room - GAP * (across - 1)) / across);
  const row = face + GAP;
  const {height} = useWindowDimensions();
  const tall = height >= TALL;
  // The faces keep the room that all of them take: nothing moves when a mood has fewer.
  const all = Math.ceil(offered.length / across) * row + ENDS.paddingTop + ENDS.paddingBottom;
  // It opens on all of them, their own in the second row. (Only a list that has to scroll may begin further down:
  // EpisodesPanel says why.) Another mood begins at its start.
  const [{mood, start}, setMood] = useState(() => ({mood: '', start: tall && all > height - REST && mine ? Math.max(0, Math.floor(offered.indexOf(mine) / across) - 1) : 0}));
  const faces = inMood(offered, mood);
  // (where all of it scrolls, the faces come up with their word)
  const list = useRef<FlatList>(null);
  const wordsAt = useRef(0);
  const show = (id: string) => {
    setMood({mood: id, start: 0});
    if (!tall) list.current?.scrollToOffset({offset: wordsAt.current, animated: true});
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
  const head = (
    <>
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
      <View onLayout={e => void (wordsAt.current = e.nativeEvent.layout.y)}>
        <Words uiId="settings.face.mood" words={moodsOf(offered).map(m => ({key: m.id, label: m.says}))} value={mood} onChange={show} style={s.words} />
      </View>
    </>
  );
  return (
    <Sheet
      title="Name and face"
      scroll={false}
      onClose={closeOverlay}
      footer={
        <Stack>
          <Save busy={busy === 'save'} disabled={!name.trim() || busy === 'photo'} onSave={() => (setBusy('save'), saveFace(me.id, {name: name.trim(), avatar, color}, had && !photo))} onBad={e => (setBusy(null), setBad(said(e)))} />
          <CloseBtn label="Cancel" />
        </Stack>
      }>
      <View style={s.hold}>
        {tall ? head : null}
        <View style={[s.faces, {height: tall ? all : height}]} accessibilityRole="radiogroup" accessibilityLabel="Face">
          <FlatList
            ref={list}
            // (another mood is another list, from its start; under a head that scrolls with it, it stays the same one)
            key={tall ? `${across}${mood}` : across}
            data={faces}
            numColumns={across}
            keyExtractor={f => f.id}
            ListHeaderComponent={tall ? null : head}
            renderItem={({item: f}) => (
              <Tap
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
            )}
            initialScrollIndex={start}
            getItemLayout={tall ? (_, i) => ({length: row, offset: row * i, index: i}) : undefined}
            initialNumToRender={8}
            windowSize={3}
            columnWrapperStyle={{gap: GAP, height: row, alignItems: 'flex-start'}}
            contentContainerStyle={[s.list, tall ? null : {minHeight: height}]}
            fadingEdgeLength={FADE}
            nestedScrollEnabled
            overScrollMode="never"
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          />
        </View>
      </View>
      <View accessibilityLiveRegion="polite">{bad ? <Text style={[type.small, s.bad]}>{bad}</Text> : null}</View>
    </Sheet>
  );
}

/** The white button of a sheet that goes away once it worked. */
function Save({busy, disabled, onSave, onBad}: {busy: boolean; disabled?: boolean; onSave: () => Promise<unknown>; onBad: (e: unknown) => void}) {
  const close = useCloseSheet();
  return <Btn primary label="Save" uiId="settings.face.save" busy={busy} disabled={disabled} onPress={() => onSave().then(() => close(), onBad)} />;
}

const s = StyleSheet.create({
  top: {flexDirection: 'row', alignItems: 'center', gap: 20, marginTop: 10, marginBottom: 22},
  side: {flex: 1, gap: 10},
  photo: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
  // (it reaches the edges of the sheet: what stands out of it, a ring or a word, is not cut before that)
  hold: {flexShrink: 1, overflow: 'hidden', marginHorizontal: -PAD, paddingHorizontal: PAD},
  colours: {flexDirection: 'row', gap: 10, marginBottom: 14},
  words: {marginHorizontal: -space.page},
  faces: {flexShrink: 1, marginHorizontal: -PAD},
  list: {paddingHorizontal: PAD, ...ENDS},
  colour: {flex: 1, maxWidth: 36, aspectRatio: 1, borderRadius: radius.small},
  ring: {outlineWidth: 2, outlineColor: colors.text, outlineOffset: 3},
  bad: {marginTop: 8, color: colors.bad},
});
