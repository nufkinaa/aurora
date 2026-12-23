// Settings, Downloads: what is said when something is ready, how big a download is and where it goes, and
// what Aurora fetches by itself.
import React, {useEffect, useState} from 'react';
import {askNotificationPermission, setDownloadNotices} from '../../homeScreen';
import {openChoose} from '../../overlay';
import {pushPhone} from '../nav';
import {fmtSize, SIZES, sizeChosen} from '../offline/rules';
import {currentVolume, hasChoice, Volume, volumeName} from '../offline/storage';
import {listVolumes, offlinePrefs, OfflinePrefs, setOfflinePrefs, useOfflineUsage} from '../offline/store';
import {Choice, Go, Part, Shared, Toggle} from './parts';

export default function Downloads({prefs, save, kid}: Shared) {
  const [refused, setRefused] = useState(false);
  const [mine, setMine] = useState(offlinePrefs());
  const keep = (p: Partial<OfflinePrefs>) => {
    setMine(was => ({...was, ...p}));
    setOfflinePrefs(p);
  };
  const {count} = useOfflineUsage();
  const [vols, setVols] = useState<Volume[]>([]);
  useEffect(() => {
    listVolumes().then(setVols);
  }, [count]);
  const vol = currentVolume(vols, mine.volume);
  const nameOf = (v: Volume) => volumeName(v, vols.filter(x => !x.primary).indexOf(v) + 1);
  const place = () =>
    openChoose({
      title: 'Save to',
      sub: 'What is here already stays where it is.',
      options: vols.filter(v => v.mounted).map(v => ({id: v.path, label: nameOf(v), sub: `${fmtSize(v.free)} free`})),
      value: vol?.path || '',
      onPick: path => keep({volume: vols.find(v => v.path === path)?.primary ? null : path}),
    });
  return (
    <>
      <Part>
        {/* one switch for two: the person's, on every device, and this phone's own notice */}
        <Toggle
          uiId="settings.ready"
          label="Tell me when something is ready"
          sub={refused ? "This phone keeps Aurora's notices off: Settings, Apps, Aurora." : 'Only what you asked for.'}
          on={prefs.readyNotice && prefs.downloadNotices}
          set={on => {
            save(on ? {readyNotice: true, downloadNotices: true} : {readyNotice: false});
            if (!on) return setRefused(false);
            setDownloadNotices(true);
            askNotificationPermission(true).then(ok => setRefused(!ok));
          }}
        />
      </Part>
      <Part title="On this device">
        <Choice uiId="settings.dlsize" label="Size of a download" options={SIZES} value={sizeChosen(mine.quality)?.id || ''} other="Not chosen yet" set={id => keep({quality: id as OfflinePrefs['quality']})} />
        <Toggle uiId="settings.wifi" label="Only on Wi-Fi" sub="Downloads wait while you are on mobile data." on={mine.wifiOnly} set={wifiOnly => keep({wifiOnly})} />
        <Toggle uiId="saved.smartnext" label="Keep the next episode with me" sub="Finish a downloaded episode, and the next one downloads." on={mine.keepNext} set={keepNext => keep({keepNext})} />
        {hasChoice(vols) ? <Go uiId="phone.settings.saveto" label="Save to" sub={vol ? `${fmtSize(vol.free)} free` : null} value={vol ? nameOf(vol) : 'This phone'} onPress={place} /> : null}
        <Go uiId="phone.settings.saved" label="What's on this device" onPress={() => pushPhone('Downloads')} />
      </Part>
      {kid === null ? (
        <Part title="What Aurora fetches">
          <Toggle uiId="settings.tidy" label="Tidy up after me" sub="Episodes Aurora fetched by itself go once you've watched them. A show's first episode and what you asked for stay." on={prefs.smartCleanup} set={smartCleanup => save({smartCleanup})} />
        </Part>
      ) : null}
    </>
  );
}
