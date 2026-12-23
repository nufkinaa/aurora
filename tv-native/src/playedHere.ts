// What this device played last, as the player saved it: Home shows it in Continue Watching before the server
// has said so.
import {registerProfileCache} from './profileScope';

type Played = {id: string; position: number; duration: number; at: number};
let last: Played | null = null;
registerProfileCache('playedHere', () => void (last = null));

export const notePlayed = (id: string, position: number, duration: number) => void (last = {id, position, duration, at: Date.now()});
/** Where `id` was left, if it was played here after `since`. */
export const playedSince = (id: string, since: number): Played | null => (last && last.id === id && last.at >= since ? last : null);
