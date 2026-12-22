// The phone's player: the shared one (playback/Player.tsx) with the phone's own face. With the server out
// of reach the copy on this phone plays instead; without one, and without any line, it says so and stays
// where the person was.
import React, {useEffect, useState} from 'react';
import {NativeModules, StyleSheet, View} from 'react-native';
import Shared from '../../playback/Player';
import {isOpen} from '../../realtime';
import {showToast} from '../../toast';
import {replacePhone} from '../nav';
import {offlineFor} from '../offline/store';

const N = (NativeModules as {AuroraOffline?: {network(): Promise<string>}}).AuroraOffline;

export default function Player(props: React.ComponentProps<typeof Shared>) {
  const {navigation, route} = props;
  const {id, stream} = route.params;
  const [go, setGo] = useState(isOpen);
  useEffect(() => {
    if (go) return;
    if (!stream && offlineFor(id)?.state === 'done') return replacePhone('OfflinePlayer', {id});
    let live = true;
    (N ? N.network() : Promise.resolve('other'))
      .catch(() => 'other')
      .then(net => {
        if (!live) return;
        if (net !== 'none') return setGo(true); // a line is there: the player tries, and says so itself
        showToast("This one isn't on this phone. It plays when the connection is back");
        if (navigation.canGoBack()) navigation.goBack();
      });
    return () => {
      live = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return go ? <Shared {...props} /> : <View style={s.dark} />;
}

const s = StyleSheet.create({dark: {flex: 1, backgroundColor: '#000000'}});
