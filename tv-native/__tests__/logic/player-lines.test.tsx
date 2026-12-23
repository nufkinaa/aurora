// A line of the player's panels that has done what it says stays under the focus: Android gives the focus of
// one that goes away to the panel's first line, and the next OK answers there.
import {act} from 'react-test-renderer';
import {episode, film, key, last, mockFocus, mockServer, open, press, said, start, wait} from './player-rig';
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

test('"Back to how they came": a second press on it moves nothing', async () => {
  mockServer.subtitleResyncUndo = {ok: true};
  await open({...film, subtitles: [{...film.subtitles[0], timing: {verdict: 'moved', by: 'audio', words: 'Moved by 2 s'}}]});
  await start();
  await key('up');
  await press('Not in time?');
  await press('Back to how they came');
  await wait(300);
  expect(last('subtitleResyncUndo')).toBeDefined();
  expect(said()).toContain("Back to the file's own timing");
  expect(mockFocus.on?.id).toBe('Back to how they came');
  await key('select');
  await wait(7000);
  await key('select');
  expect(said()).toContain('As it came');
  expect(mockFocus.on?.id).toBe('Back to how they came');
});
