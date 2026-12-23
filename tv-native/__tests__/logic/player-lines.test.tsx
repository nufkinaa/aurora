// A line of the player's panels that has done what it says stays under the focus: Android gives the focus of
// one that goes away to the panel's first line, and the next OK answers there.
import {act} from 'react-test-renderer';
import {episode, key, mockFocus, open, press, start} from './player-rig';
import {personNow, setPersonPref} from '../../src/personSync';

test('"Skips the intros of this show": one press takes it off, the next one puts it back', async () => {
  await open(episode);
  await start();
  await act(async () => setPersonPref('skipShows', ['s1']));
  await key('menu');
  await press('Skips the intros of this show');
  expect(personNow()?.skipShows).toEqual([]);
  expect(mockFocus.on?.id).toBe('Skips the intros of this show');
  await key('select');
  expect(personNow()?.skipShows).toEqual(['s1']);
  expect(mockFocus.on?.id).toBe('Skips the intros of this show, chosen');
}, 20000);
