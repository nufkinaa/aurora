// What the system Back does on the tabs' screen (PURE): Android's bottom
// navigation has one fixed start destination - Back on any other tab returns
// to it, and Back there leaves the app.
// https://developer.android.com/guide/navigation/principles ("Fixed start destination")
import type {Tab} from './tabs';

export const backOnTab = (tab: Tab): 'home' | 'leave' => (tab === 'home' ? 'leave' : 'home');
