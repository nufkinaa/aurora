// What the remote asks in a sheet: the subtitles and their timing, the sound, which TV, its name.
import React, {useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {NowState} from '../../remote/protocol';
import {colors, type} from '../theme';
import Btn, {IconBtn} from '../ui/Btn';
import Field from '../ui/Field';
import {MenuEntry, MenuLine} from '../ui/Line';
import Menu from '../ui/Menu';
import Sheet, {useCloseSheet, useFirstField} from '../ui/Sheet';
import type {Device} from './controller';
import {delayText, nudged, pickerSub} from './remoteRules';
import type {Tv} from './useTv';

const NUDGE_S = 0.5;
type On = {visible: boolean; onClose: () => void};
type Of = On & {tv: Tv; now: NowState | null};

const Timing = ({tv, now}: {tv: Tv; now: NowState}) => {
  const [late, setLate] = useState(now.subDelay || 0);
  const nudge = async (by: number) => {
    setLate(v => nudged(v, by));
    if (!(await tv.cmd('sub_delay', {by})).ok) setLate(v => nudged(v, -by));
  };
  return (
    <View style={s.late}>
      <Text style={[type.body, s.word]}>Timing</Text>
      <IconBtn icon="minus" uiId="remote.subdelay" says="Subtitles earlier" onPress={() => nudge(-NUDGE_S)} />
      <Text style={[type.name, s.value]} accessibilityLiveRegion="polite">
        {delayText(late)}
      </Text>
      <IconBtn icon="plus" uiId="remote.subdelay" says="Subtitles later" onPress={() => nudge(NUDGE_S)} />
    </View>
  );
};

const SubLines = ({tv, now}: {tv: Tv; now: NowState}) => {
  const close = useCloseSheet();
  const pick = (id: string | null) => close(() => tv.cmd('sub', {id}));
  return (
    <>
      <MenuLine label="Off" chosen={!now.sub} uiId="remote.sheet.pick" onPress={() => pick(null)} />
      {now.subs.map(t => (
        <MenuLine key={t.id} label={t.label || t.id} chosen={now.sub === t.id} uiId="remote.sheet.pick" onPress={() => pick(t.id)} />
      ))}
    </>
  );
};

export const SubtitleSheet = ({tv, now, ...on}: Of) => (
  <Sheet {...on} title="Subtitles" pad={12} footer={now?.sub ? <Timing tv={tv} now={now} /> : undefined}>
    {now ? <SubLines tv={tv} now={now} /> : null}
  </Sheet>
);

export const SoundSheet = ({tv, now, ...on}: Of) => (
  <Menu
    {...on}
    title="Sound"
    lines={(now?.audios || []).map(t => ({
      label: t.label || t.id,
      chosen: now!.audio === t.id,
      uiId: 'remote.sheet.pick',
      onPress: () => {
        if (t.id !== now!.audio) tv.cmd('audio', {id: t.id});
      },
    }))}
  />
);

type Devices = {list: Device[]; value?: string | null; onPick: (id: string) => void};
const linesOf = ({list, value, onPick}: Devices): MenuEntry[] =>
  list.map(d => ({label: d.name, sub: pickerSub(d), icon: d.kind === 'tv' ? 'tv' : 'phone', chosen: d.deviceId === value, uiId: 'remote.device.pick', onPress: () => onPick(d.deviceId)}));
export const DeviceSheet = ({visible, onClose, ...of}: On & Devices) => <Menu visible={visible} onClose={onClose} title="Your TVs" lines={linesOf(of)} />;
/** The same on the page itself, when the TV that was asked for is gone and others are on. */
export const DeviceLines = (of: Devices) => (
  <>
    {linesOf(of).map((l, i) => (
      <MenuLine key={of.list[i].deviceId} {...l} />
    ))}
  </>
);

const Name = ({was, onSave}: {was: string; onSave: (name: string) => void}) => {
  const close = useCloseSheet();
  const field = useFirstField();
  const [name, setName] = useState(was);
  const save = () => {
    const to = name.trim();
    close(() => to && to !== was && onSave(to));
  };
  return (
    <View style={s.name}>
      <Field ref={field} value={name} onChangeText={setName} maxLength={40} accessibilityLabel="Name" selectTextOnFocus returnKeyType="done" onSubmitEditing={save} />
      <Btn primary label="Save" uiId="remote.rename" onPress={save} />
    </View>
  );
};
export const NameSheet = ({was, onSave, ...on}: On & {was: string; onSave: (name: string) => void}) => (
  <Sheet {...on} title="Name it">
    <Name was={was} onSave={onSave} />
  </Sheet>
);

const s = StyleSheet.create({
  late: {flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 13},
  word: {flex: 1, color: colors.textDim},
  value: {minWidth: 74, textAlign: 'center', fontVariant: ['tabular-nums']},
  name: {gap: 14},
});
