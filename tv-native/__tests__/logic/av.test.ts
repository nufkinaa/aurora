// What this box says it can play, told to the server when something changes (src/av.ts), over a box, an
// amplifier and a server that are played here.
export {}; // (a module: its names are its own)
const mockBox = {
  answers: {} as Record<string, unknown>,
  asked: 0,
  at25: {} as object,
  on: {} as Record<string, (e?: unknown) => void>,
};
const mockAv = {
  getCapabilities: async () => {
    mockBox.asked++;
    return {...mockBox.answers};
  },
  matchFrameRate: async (fps: number) => (fps === 25 ? mockBox.at25 : {switched: true, fromHz: 60, toHz: 24}),
  restoreFrameRate: () => {},
  setPassthrough: () => {},
  watchOutputs: () => {},
};
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  NativeModules: {AuroraAv: mockAv},
  DeviceEventEmitter: {addListener: (name: string, fn: () => void) => void (mockBox.on[name] = fn)},
  AppState: {addEventListener: (_: string, fn: () => void) => void (mockBox.on.app = fn)},
}));

type Report = {audio: {passthrough: string[]}; hdr: string[]};
let av: typeof import('../../src/av');
let sent: Report[] = [];
let answer: (r: Report) => Promise<{id?: string}>;
const post = (r: unknown) => {
  sent.push(r as Report);
  return answer(r as Report);
};
const last = () => sent[sent.length - 1].audio.passthrough;
const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const outputs = async () => {
  mockBox.on.AuroraAvOutputs();
  await wait(50);
};

beforeEach(async () => {
  jest.useFakeTimers();
  jest.resetModules();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  require('@react-native-async-storage/async-storage').__store.clear();
  mockBox.answers = {passthrough: ['ac3', 'eac3', 'dts'], hdr: ['hdr10'], maxChannels: 8};
  mockBox.asked = 0;
  sent = [];
  answer = async () => ({id: String(sent.length).padStart(16, '0')});
  av = require('../../src/av');
  await av.reportCaps(post, 'http://srv');
});
afterEach(() => jest.useRealTimers());

test('a sound that stands still: the server hears of it at once, the box is not asked all over again', async () => {
  await av.noteHung('dts');
  expect(last()).toEqual(['ac3', 'eac3']);
  await av.noteLie({decode: ['eac3']});
  expect([sent.length, mockBox.asked]).toEqual([3, 1]);
  mockBox.answers = {...mockBox.answers, hdr: ['hdr10', 'hlg']};
  await outputs();
  expect([sent.length, mockBox.asked]).toEqual([4, 2]);
});

test('the blink of our own change of rate is no soundbar switched on: what stood still is not tried again for it', async () => {
  await av.noteHung('dts');
  await av.matchFrameRate(23.976, 450);
  await wait(5000);
  await outputs();
  expect(last()).toEqual(['ac3', 'eac3']);
  await wait(7000000); // the film is over: the screen goes back
  av.restoreFrameRate(1500);
  await wait(7000);
  await outputs();
  expect(last()).toEqual(['ac3', 'eac3']);
  await wait(60000); // and now somebody switches the soundbar on
  await outputs();
  expect(last()).toEqual(['ac3', 'eac3', 'dts']);
});

test('a TV without 50 Hz: a film in 25 waits for nothing, but for the screen that goes back from the film before', async () => {
  mockBox.at25 = {switched: false, reason: 'no mode for 25.0 fps'};
  await av.matchFrameRate(25, 450);
  expect(av.knownNoMode(25)).toBe(true);
  await av.matchFrameRate(23.976, 450);
  await wait(3000000);
  av.restoreFrameRate(1500);
  await wait(500); // (the next episode is there before the screen has gone back)
  expect(av.knownNoMode(25)).toBe(false);
  mockBox.at25 = {switched: true, fromHz: 24, toHz: 60};
  await av.matchFrameRate(25, 450);
  mockBox.at25 = {switched: false, reason: 'no mode for 25.0 fps'};
  await av.matchFrameRate(25, 450);
  av.restoreFrameRate(1500);
  await wait(2000);
  expect(av.knownNoMode(25)).toBe(true);
});

test('the soundbar comes back while the box is being asked about its going: it is heard of', async () => {
  const all = mockBox.answers;
  mockBox.answers = {passthrough: [], hdr: ['hdr10']};
  answer = () => new Promise(r => setTimeout(() => r({}), 2000));
  await outputs();
  await wait(5500); // (looked at twice, and on its way to the server)
  expect(last()).toEqual([]);
  mockBox.answers = all;
  await outputs();
  await wait(5000);
  expect(last()).toEqual(['ac3', 'eac3', 'dts']);
});

test('"Surround sound" switched off: a film that was read before still says "as it is", and no sound of it is a lie', async () => {
  av.setPassthrough(false);
  await av.noteLie({passthrough: ['ac3']}); // (the player found no output for it: only stereo was allowed)
  await av.noteLie({decode: ['eac3']});
  av.setPassthrough(true);
  await outputs();
  expect(last()).toEqual(['ac3', 'eac3', 'dts']);
  expect(av.outputsDolby()).toBe(true);
  await av.noteLie({passthrough: ['ac3']});
  expect(last()).toEqual(['eac3', 'dts']);
});

const lies = () => require('@react-native-async-storage/async-storage').__store.get('aurora.av.lies') || '';
test('the soundbar is still waking, or headphones were put on: a sound that found no way out is no lie of the box', async () => {
  const all = mockBox.answers;
  mockBox.answers = {...all, passthrough: []};
  await av.noteLie({passthrough: ['dts']}); // (its output would not open)
  expect([lies(), last()]).toEqual(['', []]); // …and the server hears at once what the box says now
  mockBox.answers = all;
  await outputs();
  expect(last()).toEqual(['ac3', 'eac3', 'dts']);
  await av.noteLie({passthrough: ['dts']}); // the same, and the box still says it takes it
  expect(last()).toEqual(['ac3', 'eac3']);
});

test('a month is a month: a film that fails the same way again does not keep the rest off any longer', async () => {
  const day = 24 * 3600 * 1000;
  await av.noteLie({passthrough: ['dts']});
  await av.noteLie({video: ['dv:8']});
  await wait(20 * day);
  await av.noteLie({video: ['dv:8']});
  expect(last()).toEqual(['ac3', 'eac3']);
  await wait(11 * day);
  await outputs();
  expect(last()).toEqual(['ac3', 'eac3', 'dts']);
});

test('an old film in mono that the output does not take: Dolby Digital in 5.1 goes on', async () => {
  await av.noteLie({passthrough: ['ac3']}, true);
  expect([lies(), last(), av.outputsDolby()]).toEqual(['', ['ac3', 'eac3', 'dts'], true]);
});

test('a player that was built for stereo gets no Dolby from the server, whatever was chosen since', () => {
  av.setPassthrough(false);
  expect(av.outputsDolby()).toBe(false);
  av.setPassthrough(true);
  expect(av.outputsDolby()).toBe(true);
});
