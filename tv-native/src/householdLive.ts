// [household] The live half of household recommendations on the TV.
//
// THE PING. When someone recommends a title to this profile, the server sends
// the profile's open apps `{type: "household_recs", profile}` over the live
// socket — content-free on purpose (no title, no name). This TV then asks its
// own gated route (GET /api/profiles/:id/household?slim=1) and says what is
// new in a toast — "Dana recommended Dune" / "3 new recommendations from your
// household" (householdRecs.ts arrivalToast) — and Home's row is read again.
//
// THE SAME ARRIVAL IS NEVER TOASTED TWICE: `newest` is the newest
// recommendation time (the SERVER's clock — the two clocks never meet) this
// TV has already shown, from Home's row or an earlier ping; only what is newer
// is news. A repeat send (it only changes the note) moves no time, so it
// toasts nothing.
//
// THE TOAST HAS NO "Show" BUTTON on the TV: toasts here never take focus (a
// toast that grabbed the D-pad mid-browse would move what the viewer is on).
// The closest equivalent: the row on Home is up to date the moment the toast
// shows, and Show all is at the end of it.
//
// householdChanged() / onHouseholdChanged(): anything that changes what the
// row holds (a ping, Not for me, a send) tells Home, which reads its rows
// again the way it does on library_updated. What was waved off ("Not for me",
// "No more from Dana") is named, and Home takes those cards out at once.
import {AppState} from 'react-native';
import {api, HeroItem} from './api';
import {arrivalToast, lovedToast, ltr, newestAt, HhCard} from './householdRecs';
import {registerProfileCache} from './profileScope';
import {onMessage} from './realtime';
import {showToast} from './toast';
import {track} from './usage';

let profile: string | null = null;
let newest = 0;
let asking = false;
let another = false; // a ping that came while one was being asked about
export type Which = (hh: NonNullable<HeroItem['hh']>) => boolean;
const changeFns = new Set<(which?: Which) => void>();

/** Home (and the Show all page) re-read when this fires; `which` were waved off. Returns the unsubscribe. */
export const onHouseholdChanged = (fn: (which?: Which) => void) => {
  changeFns.add(fn);
  return () => {
    changeFns.delete(fn);
  };
};
export const householdChanged = (which?: Which) => {
  for (const fn of [...changeFns]) {
    try {
      fn(which);
    } catch {}
  }
};

/** What this TV has already shown (Home's household row, the Show all page): no toast for it. */
export const noteShown = (items: HhCard[] | null | undefined) => {
  newest = Math.max(newest, newestAt(items));
};

const check = async () => {
  const me = profile;
  if (!me) return;
  if (asking) {
    another = true; // (the answer on its way may be from before it)
    return;
  }
  asking = true;
  try {
    const r = await api.household(me);
    if (profile !== me) return;
    const items = (r.items || []) as HhCard[];
    const text = arrivalToast(items, newest);
    noteShown(items);
    if (text) {
      // (a line that starts with a Hebrew name still reads left to right: householdRecs.ts ltr)
      showToast(ltr(text));
      track('feat', {f: 'hhrec-toast'});
    }
  } catch {
    // no toast; the row is still read again below
  } finally {
    asking = false;
  }
  householdChanged();
  if (another) {
    another = false;
    check();
  }
};

// The server tells such a line to the first app that asks, and never again: one that nobody looks at (the TV
// went to another app, the phone is in a pocket) leaves it to the one in their hand, and asks when it is back.
let lovedWaits = false;
AppState.addEventListener('change', s => void (s === 'active' && lovedWaits && checkLoved()));

/** Somebody loved what this person sent: one line, once. */
const checkLoved = async () => {
  const me = profile;
  if (!me) return;
  lovedWaits = AppState.currentState === 'background';
  if (lovedWaits) return;
  const text = lovedToast((await api.householdLoved(me).catch(() => null))?.items);
  if (text && profile === me) showToast(ltr(text), 5000);
};

/** SessionWiring: listen for the pings as `profileId`. Returns the unsubscribe. */
export const startHouseholdLive = (profileId: string) => {
  profile = profileId;
  const off = onMessage('household_recs', d => {
    if (String(d.profile || '') !== profile) return;
    check();
  });
  // (begun, finished or taken off on another device: Home and My List read again)
  const offMoved = onMessage('home_moved', d => {
    if (String(d.profile || '') !== profile) return;
    api.stateElsewhere();
    householdChanged();
  });
  // (such a word is said once: whoever had no line, asleep or without Wi-Fi, reads again when it is back)
  let greeted = false;
  const offBack = onMessage('welcome', () => {
    if (greeted) {
      api.stateElsewhere();
      householdChanged();
    }
    greeted = true;
  });
  const offLoved = onMessage('household_loved', d => void (String(d.profile || '') === profile && checkLoved()));
  return () => {
    off();
    offLoved();
    offMoved();
    offBack();
    if (profile === profileId) profile = null;
  };
};

registerProfileCache('householdLive', () => {
  profile = null;
  newest = 0;
  asking = another = lovedWaits = false;
});

/** for the tests */
export const _householdLive = {check, state: () => ({profile, newest, asking})};

/** Tell a person's recommendations to stop, or start again; they are not told. */
export async function hear(profileId: string, who: string, on: boolean) {
  const muted = ((await api.householdSettings(profileId)).people || []).filter(p => p.muted && p.id !== who).map(p => p.id);
  await api.setHouseholdSettings(profileId, {muted: on ? muted : [...muted, who]});
  householdChanged(on ? undefined : hh => hh.from.every(f => f.id === who));
}
