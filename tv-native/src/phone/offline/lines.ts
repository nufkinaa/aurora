// What can be done with a copy on its way to this phone: the lines of its menu.
import type {MenuLines} from '../ui/Menu';
import {ACTIVE_STATES} from './rules';
import {cancelOffline, letOnMobile, pauseOffline, resumeOffline, Saved} from './store';

export const copyLines = (c: Saved): MenuLines => [
  c.waitingWifi && {icon: 'download', label: 'Use mobile data this time', uiId: 'download.mobile', onPress: () => letOnMobile(c.id)},
  ACTIVE_STATES.includes(c.state)
    ? {icon: 'pause', label: 'Pause', uiId: 'download.pause', onPress: () => pauseOffline(c.id)}
    : {icon: c.state === 'failed' ? 'replay' : 'play', label: c.state === 'failed' ? 'Try again' : 'Carry on', uiId: 'download.again', onPress: () => resumeOffline(c.id)},
  {icon: 'close', label: 'Stop', uiId: 'download.stop', onPress: () => cancelOffline(c.id)},
];
