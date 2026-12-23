// Somebody asks this person in to watch together (they stand on Home too: useParties.ts). On the phone
// the words can be pressed; on the TV toasts take no focus, so they say where to go.
import {resolvePartyRoute} from './party';
import {isPhone} from './formFactor';
import {onMessage} from './realtime';
import {navRef, pushScreen} from './rootNav';
import {ltr} from './householdRecs';
import {showToast} from './toast';
import {track} from './usage';

const join = async (code: string) => {
  let away = false;
  const route = await resolvePartyRoute(code, () => (away = true));
  if (!route) return showToast(away ? "Can't reach Aurora. Try again." : 'They stopped watching');
  track('feat', {f: 'party_join'});
  pushScreen('Player', {...route, party: code});
};

export const startPartyInvites = () =>
  onMessage('party_invite', d => {
    const p = d.party as {code?: string; title?: string} | undefined;
    if (!p?.code) return;
    const words = ltr(`${d.by} is watching ${p.title}.`);
    if (isPhone()) showToast(`${words} Come along?`, 8000, {label: 'Join', onPress: () => void join(p.code!)});
    else showToast(`${words} Join them ${navRef.isReady() && navRef.getCurrentRoute()?.name === 'Home' ? 'at the top of this page' : 'from Home'}`, 8000);
  });
