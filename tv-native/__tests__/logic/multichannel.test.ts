// Does this box's sound output take more than two channels? (avCaps.ts
// takesMultichannel; streaming round 3 — the copy/encode URL then asks the
// server for the film's own 5.1 with &snd=mc.)
import {takesMultichannel} from '../../src/avCaps';

describe('the sound output', () => {
  test('the Mi TV (its own report): yes', () => {
    expect(takesMultichannel({passthrough: ['ac3', 'dts', 'dtshd', 'eac3', 'eac3-joc', 'truehd'], maxChannels: 10})).toBe(true);
  });
  test('more than two PCM channels out (a receiver, a soundbar): yes', () => {
    expect(takesMultichannel({passthrough: [], maxChannels: 6})).toBe(true);
  });
  test('a surround bitstream taken as it is, even with a stereo PCM path: yes', () => {
    expect(takesMultichannel({passthrough: ['ac3'], maxChannels: 2})).toBe(true);
    expect(takesMultichannel({passthrough: ['eac3']})).toBe(true);
  });
  test('plain stereo out: no (it keeps stereo)', () => {
    expect(takesMultichannel({passthrough: [], maxChannels: 2})).toBe(false);
    expect(takesMultichannel({passthrough: []})).toBe(false);
    expect(takesMultichannel({passthrough: ['pcm'], maxChannels: 2})).toBe(false);
  });
  test('nothing known: no', () => {
    expect(takesMultichannel(null)).toBe(false);
    expect(takesMultichannel(undefined)).toBe(false);
    expect(takesMultichannel({})).toBe(false);
  });
});
