// Settings, Devices: your TVs, help, this app's version, and where you are signed in.
import React, {useState} from 'react';
import {Linking, StyleSheet, View} from 'react-native';
import {getBaseUrl} from '../../api';
import {openActions, openReport} from '../../overlay';
import {showToast} from '../../toast';
import {sinceWords} from '../../when';
import {pushPhone} from '../nav';
import {useDevices} from '../remote/controller';
import {deviceLine} from '../remote/remoteRules';
import Bone from '../ui/Bone';
import Btn from '../ui/Btn';
import Line from '../ui/Line';
import {checkNow, running, useUpdate} from '../update/store';
import {Go, Hint, Part, Shared, Toggle} from './parts';
import {groupDevices} from './rules';
import {endSessions, said, signOutElsewhere, useSessions, useUser} from './server';

export default function Devices(p: Shared) {
  const {user} = useUser(p.profileId);
  return (
    <>
      {p.kid === null ? <Tvs {...p} /> : null}
      <Help />
      {p.kid === null && user ? <SignedIn profileId={p.profileId} /> : null}
    </>
  );
}

function Tvs({prefs, save}: Shared) {
  const tvs = useDevices().filter(d => d.kind === 'tv' || d.wall);
  const rate = prefs.matchFrameRate !== 'off';
  const surround = prefs.surround !== 'stereo';
  // "Automatic" is one word for the two under it
  const [byHand, setByHand] = useState(false);
  const open = byHand || !rate || !surround;
  return (
    <Part title="Your TVs">
      {tvs.map(d => (
        <Go key={d.deviceId} uiId="phone.settings.remote" label={d.name} sub={deviceLine(d).replace(/^Ready$/, 'On')} value="Remote" onPress={() => pushPhone('Remote', {deviceId: d.deviceId})} />
      ))}
      <Go uiId="phone.settings.pair" label="Sign in a TV" sub="Type the code the TV shows." onPress={() => pushPhone('PairTv', {code: null})} />
      <Go uiId="settings.apps" label="Get Aurora for a TV" sub="How to put it there, step by step." onPress={() => Linking.openURL(`${getBaseUrl()}/install#tv`).catch(() => {})} />
      <Toggle
        uiId="settings.tvauto"
        label="Automatic picture and sound"
        sub="Your TVs pick what suits them."
        on={!open}
        set={on => {
          setByHand(!on);
          if (on) save({matchFrameRate: 'auto', surround: 'auto'});
        }}
      />
      {open ? (
        <>
          <Toggle uiId="settings.av.fps" label="Match the movie's frame rate" sub="Slow camera moves stay smooth. The screen goes dark for a second when a movie starts." on={rate} set={on => save({matchFrameRate: on ? 'auto' : 'off'})} />
          <Toggle uiId="settings.av.surround" label="Surround sound" sub="Dolby and DTS go to your TV or soundbar as they are." on={surround} set={on => save({surround: on ? 'auto' : 'stereo'})} />
        </>
      ) : null}
    </Part>
  );
}

const CHECKED = {
  latest: 'You have the newest version',
  refused: 'You have the newest version',
  none: 'There is no newer one',
  offline: "You're offline. Try again when you're connected.",
  server: "Aurora didn't answer. Try again in a moment.",
} as const;
function Help() {
  const u = useUpdate();
  const [asking, setAsking] = useState(false);
  const mine = running().versionName;
  const newer = u.info && u.info.version !== mine ? u.info.version : null;
  const look = async () => {
    if (asking) return;
    setAsking(true);
    const r = await checkNow().catch(() => 'server' as const);
    setAsking(false);
    if (r in CHECKED) showToast(CHECKED[r as keyof typeof CHECKED]);
  };
  return (
    <Part title="Help">
      <Go uiId="settings.whatsnew" label="What's new" onPress={() => pushPhone('WhatsNew')} />
      <Go uiId="settings.report" label="Report a problem" onPress={() => openReport()} />
      <Line uiId="settings.update" label={`Version ${mine}`} sub={asking ? 'Looking for a newer one' : newer ? `${newer} is ready.` : 'Look for a newer one'} value={newer && !asking ? 'Update' : null} onPress={look} />
    </Part>
  );
}

const FIRST = 5;
function SignedIn({profileId}: {profileId: string}) {
  const [rows, setRows] = useSessions(true);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState('');
  if (rows === 'failed')
    return (
      <Part title="Signed in as you">
        <Hint>Couldn't read the list. Try again in a moment.</Hint>
      </Part>
    );
  if (!rows)
    return (
      <Part title="Signed in as you">
        <Bone w="60%" h={18} style={s.bone} />
        <Bone w="45%" h={18} style={s.bone} />
      </Part>
    );
  const list = groupDevices(rows);
  const end = async (label: string, keys: string[]) => {
    setBusy(label);
    try {
      await endSessions(keys);
      setRows(rows.filter(r => !keys.includes(r.key)));
    } catch {
      showToast("Couldn't sign it out. Try again.");
    }
    setBusy('');
  };
  const everywhere = () =>
    openActions({
      title: 'Sign out everywhere else?',
      sub: 'Your TVs, phones and other browsers will ask you to sign in again.',
      items: [
        {
          label: 'Sign out',
          danger: true,
          onPress: async () => {
            try {
              await signOutElsewhere(profileId);
              setRows(rows.filter(r => r.current));
              showToast('Only this device is signed in now');
            } catch (e) {
              showToast(said(e, "Couldn't do that. Try again."));
            }
          },
        },
        {label: 'Not now', onPress: () => {}},
      ],
    });
  return (
    <Part title="Signed in as you">
      {list.slice(0, all ? undefined : FIRST).map(d => (
        <Line
          key={d.label}
          label={d.label}
          sub={d.current ? (d.keys.length ? 'This one, and others like it' : 'This one') : `Last used ${sinceWords(d.at)}`}
          right={d.current ? null : <Btn quiet small label="Sign out" says={`Sign out ${d.label}`} uiId="settings.signout.one" busy={busy === d.label} onPress={() => end(d.label, d.keys)} style={s.end} />}
        />
      ))}
      {list.length > FIRST && !all ? (
        <View style={s.all}>
          <Btn quiet small label={`All ${list.length}`} uiId="settings.devices.all" onPress={() => setAll(true)} style={s.end} />
        </View>
      ) : null}
      {rows.length > 1 ? <Line danger uiId="settings.signout.all" label="Sign out everywhere else" onPress={everywhere} /> : null}
    </Part>
  );
}

const s = StyleSheet.create({
  bone: {marginVertical: 14},
  end: {marginRight: -12},
  all: {flexDirection: 'row', marginLeft: -12, paddingVertical: 8},
});
