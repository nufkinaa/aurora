// What can be done with a copy on this phone, or on its way to it: the lines of its menu.
import {pushPhone} from '../nav';
import type {MenuLines} from '../ui/Menu';
import {ACTIVE_STATES} from './rules';
import {cancelOffline, letOnMobile, pauseOffline, removeOffline, resumeOffline, Saved} from './store';

export const copyLines = (c: Saved): MenuLines =>
  c.state === 'done'
    ? [
        {icon: 'play', label: 'Play', uiId: 'saved.play', onPress: () => pushPhone('OfflinePlayer', {id: c.id})},
        {icon: 'trash', label: 'Remove from this device', uiId: 'saved.remove', onPress: () => removeOffline(c.id)},
      ]
    : [
        c.waitingWifi && {icon: 'download', label: 'Use mobile data this time', uiId: 'download.mobile', onPress: () => letOnMobile(c.id)},
        ACTIVE_STATES.includes(c.state)
          ? {icon: 'pause', label: 'Pause', uiId: 'download.pause', onPress: () => pauseOffline(c.id)}
          : {icon: c.state === 'failed' ? 'replay' : 'play', label: c.state === 'failed' ? 'Try again' : 'Carry on', uiId: 'download.again', onPress: () => resumeOffline(c.id)},
        {icon: 'close', label: 'Stop', uiId: 'download.stop', onPress: () => cancelOffline(c.id)},
      ];
