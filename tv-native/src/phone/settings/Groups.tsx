// The groups of Settings, as they stand on You: each a page of its own (screens/Settings.tsx).
import React from 'react';
import {LANGS, usePrefs} from '../../settings';
import {pushPhone} from '../nav';
import {sizeChosen} from '../offline/rules';
import {offlinePrefs} from '../offline/store';
import type {IconName} from '../ui/Icon';
import {Go, Part} from './parts';
import {useUser} from './server';

export const GROUPS = {account: 'Account', watching: 'Watching', subtitles: 'Subtitles', downloads: 'Downloads', devices: 'Devices'};
type Group = keyof typeof GROUPS;
/** Children mode has no downloads, and nothing in Account but what stands on You. */
export const groupsFor = (child: boolean) => (Object.keys(GROUPS) as Group[]).filter(g => !child || (g !== 'downloads' && g !== 'account'));

export default function Groups({profileId, child}: {profileId: string; child: boolean}) {
  const {prefs} = usePrefs();
  const {user} = useUser(profileId);
  const size = sizeChosen(offlinePrefs().quality)?.label;
  const at: Record<Group, [icon: IconName, note: string]> = {
    account: ['lock', user ? 'Email, password' : 'Password'],
    watching: ['film', `${prefs.autoplayNext ? 'Plays the next episode' : 'Waits after an episode'}, ${prefs.skipIntros ? 'skips intros' : 'keeps intros'}`],
    subtitles: ['cc', `${LANGS.find(l => l.id === prefs.subLang)?.label || 'Language'}, how they look, sound`],
    downloads: ['download', size ? `${size} size, notices` : 'Size, notices'],
    devices: ['tv', child ? "This app's version" : 'Your TVs, where you are signed in'],
  };
  return (
    <Part title="Settings">
      {groupsFor(child).map(g => (
        <Go key={g} icon={at[g][0]} uiId="settings.group" label={GROUPS[g]} sub={at[g][1]} onPress={() => pushPhone('Settings', {page: g})} />
      ))}
    </Part>
  );
}
