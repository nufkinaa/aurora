// An episode that starts in the seconds in which nobody answers: what is asked once for it is asked again.
import {setPersonPref} from '../../src/personSync';
import {episode, film, mockServer, mockVideo, open, press, said, start, wait} from './player-rig';

const no = (status: number) => Object.assign(new Error('no answer'), {status});

test('the intro somebody marked by hand is offered, though the first question about it found nobody', async () => {
  let asked = 0;
  mockServer.intro = () => (asked++ ? {start: 20, end: 80} : Promise.reject(no(502)));
  await open(episode);
  await wait(2500);
  await start(20);
  await press('Skip intro');
  await wait(600);
  expect(asked).toBe(2);
  expect(mockVideo.seeks[mockVideo.seeks.length - 1]).toBe(80);
});

test('a show nobody marked is asked about once', async () => {
  let asked = 0;
  mockServer.intro = () => (asked++, Promise.reject(no(404)));
  await open(episode);
  await start(20);
  await wait(30000);
  expect(asked).toBe(1);
});

// Aurora looks for subtitles in the person's language where a film has none, and that takes seconds.
const noHebrew = {...film, subtitles: film.subtitles.slice(0, 1)};
const theirs = () => setPersonPref('subLang', 'he');

test('subtitles that were found while the line was gone come on once it is back', async () => {
  theirs();
  let asked = 0;
  mockServer.subtitlesFetch = () => (asked++ ? {tracks: []} : Promise.reject(no(0))); // (nothing new: they are there)
  await open(noHebrew, {}, () => (asked ? film : noHebrew));
  await wait(2500);
  await start(5);
  expect(asked).toBe(2);
  expect(said()).toContain('שלום');
});

test('none to be had: asked once, and the film goes on without', async () => {
  theirs();
  let asked = 0;
  mockServer.subtitlesFetch = () => (asked++, Promise.reject(no(404)));
  await open(noHebrew);
  await start(5);
  await wait(30000);
  expect(asked).toBe(1);
});
