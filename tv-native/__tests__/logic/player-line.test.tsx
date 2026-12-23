// An episode that starts in the seconds in which nobody answers: what is asked once for it is asked again.
import {episode, mockServer, open, press, mockVideo, start, wait} from './player-rig';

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
