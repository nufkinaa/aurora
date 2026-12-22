// "Update Aurora": the app's own new version (update/store.ts has every step). Android asks to confirm,
// and the first time to allow Aurora to install apps. Later holds that version back for a day. The new
// version says what is new here, once.
import React from 'react';
import {StyleSheet, Text} from 'react-native';
import {allowInstalls, dismissUpdated, later, running, updateNow, useUpdate} from '../update/store';
import Btn, {Stack} from '../ui/Btn';
import Sheet, {CloseBtn} from '../ui/Sheet';
import Track from '../ui/Track';
import {colors, type} from '../theme';

const WORKING = {downloading: 'Downloading', verifying: 'Checking', installing: 'Waiting for Android', confirm: 'Waiting for Android'} as const;

export default function UpdateSheet() {
  const u = useUpdate();
  const v = u.info?.version || '';
  if (u.phase === 'updated')
    return (
      <Sheet
        title={`This is Aurora ${v}`}
        onClose={dismissUpdated}
        footer={
          <Stack>
            <CloseBtn primary uiId="phone.update.done" label="Got it" />
          </Stack>
        }>
        <Text style={type.body}>{u.info?.notes || 'You have the newest version. You are still signed in, and what you downloaded is still here.'}</Text>
      </Sheet>
    );
  const working = u.phase in WORKING ? WORKING[u.phase as keyof typeof WORKING] : null;
  return (
    <Sheet
      visible={u.phase !== 'hidden'}
      onClose={later}
      title="There is a new Aurora"
      sub={`Version ${v}. This phone has ${running().versionName}.`}
      footer={
        <Stack>
          {u.phase === 'permission' ? (
            <Btn primary uiId="phone.update.allow" label="Open Android's settings" onPress={allowInstalls} />
          ) : (
            <Btn primary uiId="update.install" label={working || (u.phase === 'failed' ? 'Try again' : u.phase === 'notInstalled' ? 'Install it' : 'Update')} busy={!!working} onPress={updateNow} />
          )}
          <CloseBtn uiId="update.later" label={u.phase === 'downloading' || u.phase === 'verifying' ? 'Cancel' : 'Later'} />
        </Stack>
      }>
      {u.info?.notes && !working ? <Text style={type.body}>{u.info.notes}</Text> : null}
      {u.phase === 'permission' ? <Text style={[type.body, s.next]}>Android asks this once: allow Aurora to install apps, then come back. The update goes on by itself.</Text> : null}
      {u.phase === 'downloading' ? <Track share={Math.max(0.02, u.pct)} style={s.track} /> : null}
      {working ? (
        <Text style={type.body} accessibilityLiveRegion="polite">
          {u.line}
        </Text>
      ) : null}
      {u.error && !working ? (
        <Text style={[type.body, s.next, u.phase === 'failed' && s.bad]} accessibilityRole="alert">
          {u.error}
        </Text>
      ) : null}
    </Sheet>
  );
}

const s = StyleSheet.create({
  next: {marginTop: 12, color: colors.text},
  track: {marginTop: 12, marginBottom: 12},
  bad: {color: colors.bad},
});
