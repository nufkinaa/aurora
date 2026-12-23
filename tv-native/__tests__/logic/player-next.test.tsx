// The TV's player around the intro, the credits and the next episode: a press in the wrong moment, a
// count nobody watches, a server that is slow or away.
import {episode, key, mockServer, mockVideo, open, report, said, start, wait} from './player-rig';

describe('the intro', () => {
  test('its button pressed the moment it is there skips, though the film has not told its place since', async () => {
    mockServer.introAuto = {intro: {start: 20, end: 80}};
    await open(episode);
    await start(15.5); // (the last word of the film: 19.5)
    expect(said()).not.toContain('Skip intro');
    await wait(500);
    expect(said()).toContain('Skip intro');
    await key('select');
    await wait(600);
    expect(mockVideo.seeks.pop()).toBe(80);
    expect(said()).not.toContain('Skip intro');
  });

  test('a server that did not answer once is asked again', async () => {
    let asked = 0;
    mockServer.introAuto = () => (asked++ ? {intro: {start: 20, end: 80}} : Promise.reject(new Error('502')));
    await open(episode);
    await start(1);
    await wait(2500);
    await report(21);
    expect(said()).toContain('Skip intro');
  });
});
