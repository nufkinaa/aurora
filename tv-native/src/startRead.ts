// What a start needs from this box's storage: who was in, what their server said of itself, and the Home it kept
// for them. The ping, the questions about the sign-in and the first picture all wait for it, and opening that
// storage is most of the wait. It is done beside the JS thread, so the entry files set it out first thing: the app
// is taken in and its first page drawn meanwhile (AppRoot.tsx reads what is there by then).
import {primeSnapshot} from './homeSnapshot';
import {loadMustReset, loadSaid, loadSession} from './storage';

const read = () => {
  const session = loadSession();
  // Home's last answer for the profile this box was in: read now, while the server is found and the profile
  // checked, so Home can draw it in its first frame (homeSnapshot.ts says when it may)
  session.then(s => primeSnapshot(s.profileId));
  return Promise.all([session, loadSaid(), loadMustReset()]);
};
let first: ReturnType<typeof read> | null = null;

export const readAhead = () => {
  first = read();
};
/** The first start takes what was read ahead. A later one (Retry, a sign-in taken away, the app opened again in a
 *  process that lived on) reads what is stored now. */
export const startRead = () => {
  const p = first || read();
  first = null;
  return p;
};
