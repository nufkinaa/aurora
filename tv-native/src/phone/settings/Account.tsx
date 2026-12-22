// Settings, Account: who you are and how you get in.
import React, {useEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {api, getAuthMode} from '../../api';
import {useApp} from '../../AppContext';
import {ageWords} from '../../childMode';
import {loadMe, useMe} from '../../navSection';
import {openActions, openChildMode, openPanel} from '../../overlay';
import {showToast} from '../../toast';
import {forgetLast} from '../auth/state';
import {resetTabs} from '../tabs';
import Bone from '../ui/Bone';
import Empty from '../ui/Empty';
import Face from '../ui/Face';
import Line from '../ui/Line';
import Tap from '../ui/Tap';
import {colors, type} from '../theme';
import {deleteProfile, said, signOut, useUser} from './server';
import FaceSheet from './FaceSheet';
import {Go, Part, Shared, Toggle} from './parts';
import {EmailSheet, GoogleSheet, PasswordSheet} from './SignInSheets';

// (known from the last visit: the page stands there at once)
let known: {google: boolean; others: boolean} | null = null;

export default function Account({prefs, save, kid, profileId}: Shared) {
  const {switchProfile} = useApp();
  const me = useMe(profileId);
  const {user, waiting, ask} = useUser(profileId);
  const mode = getAuthMode();
  const [can, setCan] = useState(known);
  // (all at once: a line that came later would push the others from under a finger)
  useEffect(() => {
    Promise.all([
      api.serverInfo().then(i => !!i.googleDevice, () => !!known?.google),
      mode === 'open' && api.profiles().then(all => all.length > 1, () => !!known?.others),
    ]).then(([google, others]) => setCan((known = {google, others})));
  }, [mode]);
  // (nothing at all is known of them: the server did not answer)
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (me) return;
    const t = setTimeout(() => setLate(true), 1500);
    return () => clearTimeout(t);
  }, [me, late]);
  if (!me)
    return late ? (
      <Empty
        title="Can't reach Aurora"
        text="Check your connection, or give it a moment."
        action={{
          label: 'Try again',
          uiId: 'mylist.retry',
          onPress: () => {
            setLate(false);
            loadMe(profileId, 0);
          },
        }}
      />
    ) : null;
  const child = kid !== null;
  const leave = () => {
    resetTabs();
    switchProfile();
  };
  const remove = () =>
    openActions({
      title: `Delete ${me.name}?`,
      sub: "What you watched, your list and your ratings go with it. This can't be undone.",
      items: [
        {
          label: 'Delete',
          danger: true,
          uiId: 'settings.delete',
          onPress: () =>
            deleteProfile(profileId).then(
              () => forgetLast().then(leave),
              e => showToast(said(e, "Couldn't delete it.")),
            ),
        },
        {label: 'Keep it', onPress: () => {}},
      ],
    });
  return (
    <>
      <Tap flat hitSlop={0} uiId="settings.face" accessibilityRole="button" accessibilityLabel={`${me.name}, change your name and face`} onPress={() => openPanel(<FaceSheet me={me} />)} style={s.who}>
        <Face who={me} />
        <View style={s.words}>
          <Text style={s.name}>{me.name}</Text>
          {user?.username ? <Text style={type.small}>{`@${user.username}`}</Text> : null}
        </View>
        <Text style={type.body}>Change</Text>
      </Tap>
      {waiting || !can ? (
        [0, 1, 2, 3].map(i => <Bone key={i} w={`${64 - i * 8}%`} h={20} style={s.bone} />)
      ) : (
        <Part>
          {user && !child ? <Go uiId="settings.email" label="Email" value={user.email || 'Add'} onPress={() => openPanel(<EmailSheet id={profileId} user={user} onDone={ask} />)} /> : null}
          {child ? null : <Go uiId="settings.password" label="Password" value={me.hasPassword ? 'Change' : 'None'} onPress={() => openPanel(<PasswordSheet me={me} signedIn={!!user} open={mode === 'open'} />)} />}
          {user && !child && user.hasGoogle ? <Line label="Google" right={<Text style={[type.body, s.good]}>Connected</Text>} says="Google, connected" /> : null}
          {user && !child && !user.hasGoogle && can.google ? <Go uiId="settings.google" label="Google" sub="Sign in with one tap." value="Connect" onPress={() => openPanel(<GoogleSheet onDone={ask} />)} /> : null}
          {user === null && !child && mode !== 'open' ? <Go uiId="settings.link" label="Sign in" sub="You are not signed in on this phone." onPress={leave} /> : null}
          <Go
            uiId="child.open"
            label={child ? 'Leave Children mode' : 'Children mode'}
            sub={child ? 'Takes the passcode.' : 'Only what suits a child, on every device signed in as you.'}
            value={child ? ageWords(kid) : 'Off'}
            onPress={openChildMode}
          />
          {child ? null : <Toggle uiId="settings.usage" label="Help improve Aurora" sub="Shares which buttons you use. Never what you watch, search or type." on={prefs.usageStats} set={usageStats => save({usageStats})} />}
          {user && !child ? <Line danger uiId="you.signout" label="Sign out" onPress={() => signOut(switchProfile)} /> : null}
          {!child && can.others ? <Line danger uiId="settings.delete" label="Delete this profile" onPress={remove} /> : null}
        </Part>
      )}
    </>
  );
}

const s = StyleSheet.create({
  who: {flexDirection: 'row', alignItems: 'center', gap: 18, paddingTop: 10, paddingBottom: 20, borderBottomWidth: 1, borderBottomColor: colors.line},
  words: {flex: 1, minWidth: 0},
  name: {color: colors.text, fontSize: 19.8, lineHeight: 26, fontWeight: '700', letterSpacing: -0.35},
  good: {color: colors.good},
  bone: {marginTop: 24, marginBottom: 20},
});
