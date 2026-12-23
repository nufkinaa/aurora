// The film's own sounds: the file is played whichever of them is heard, another one is there at once, and
// the server is asked only for what this box does not take (src/playback/way.ts, parts/stream.ts).
import {act} from 'react-test-renderer';
import {reportCaps, setPassthrough} from '../../src/av';
import {activePlayer} from '../../src/remote/player';
import {film, key, mockServer, mockVideo, open, report, said, settle, wait} from './player-rig';

const {NativeModules} = jest.requireMock('react-native') as {NativeModules: Record<string, unknown>};
const of = (index: number, language: string, label: string, sound: string, more: object = {}) => ({index, language, label, sound, original: language === 'eng', ...more});
const audioTracks = [
  of(0, 'eng', 'English', 'Dolby Digital 2.0'),
  of(1, 'eng', 'English', 'Dolby Atmos 5.1'),
  of(2, 'heb', 'Hebrew', 'Dolby Digital 5.1'),
  of(3, 'fra', 'French', 'DTS 5.1'),
  of(4, 'eng', 'English · Commentary', 'Stereo', {side: true}),
];
const play = {
  mode: 'direct',
  audio: 'passthrough',
  form: 'ac3',
  decodes: true,
  container: true,
  tracks: [
    {index: 0, audio: 'passthrough', form: 'ac3', best: 1},
    {index: 1, audio: 'passthrough', form: 'eac3-joc'},
    {index: 2, audio: 'passthrough', form: 'ac3'},
    {index: 3, audio: 'convert'},
    {index: 4, audio: 'decode', form: 'aac'},
  ],
};
const dubbed = {...film, audioTracks, play};
const FILE = 'http://srv/stream/file/f1';
const now = () => [(mockVideo.props.source as {uri: string}).uri, (mockVideo.props.selectedAudioTrack as {value: number} | undefined)?.value];
const from = () => (mockVideo.props.source as {startPosition?: number}).startPosition;
const loads = async (on: number, many = 5) => {
  await act(async () => mockVideo.props.onLoad({duration: 6000, naturalSize: {}, audioTracks: Array.from({length: many}, (_, i) => ({selected: i === on}))}));
  await settle();
};
const runs = async (at: number) => {
  await act(async () => mockVideo.props.onReadyForDisplay());
  for (let i = 1; i <= 4; i++) await report(at + i);
};
const choose = async (index: number) => {
  await act(async () => void activePlayer()!.setAudio(String(index)));
  await settle();
};

beforeEach(() => {
  NativeModules.AuroraAv = {matchFrameRate: async () => ({switched: false}), restoreFrameRate: () => {}, setPassthrough: () => {}};
  mockServer.tvTuning = {resumeAtSource: true};
});
afterEach(() => void delete NativeModules.AuroraAv);

test('the film itself, in the best sound of its language', async () => {
  await open(dubbed);
  expect(now()).toEqual([FILE, 1]);
});

test('"Play on TV" names the language the phone hears: the best sound of it here, as when the film is opened on the TV', async () => {
  await open(dubbed, {remote: {position: 600, audioLang: 'en'}});
  expect(now()).toEqual([FILE, 1]);
});
test('…and a player made anew for the same film stays with the very sound that was on', async () => {
  await open(dubbed, {remote: {position: 600, audioIdx: 0}});
  expect(now()).toEqual([FILE, 0]);
});

test('a commentary that lies before the film’s own sound is not what it starts in', async () => {
  const tracks = [of(0, 'rus', 'Russian', 'Dolby Digital 5.1'), of(1, 'eng', 'English · Commentary', 'Stereo', {side: true}), of(2, 'eng', 'English', 'Dolby Digital 5.1')];
  await open({...film, audioTracks: tracks, play: {...play, tracks: [0, 1, 2].map(index => ({index, audio: 'decode'}))}});
  expect(now()).toEqual([FILE, 2]);
});

test('…nor where the film’s own language is not known, or not in the file', async () => {
  const tracks = [of(0, 'eng', 'English · Commentary', 'Stereo', {side: true, original: false}), of(1, 'eng', 'English', 'Dolby Digital 5.1', {original: false})];
  await open({...film, audioTracks: tracks, play: {...play, tracks: [0, 1].map(index => ({index, audio: 'decode'}))}});
  expect(now()).toEqual([FILE, 1]);
});

test('a file with one sound names none', async () => {
  await open({...film, play: {mode: 'direct', audio: 'decode', decodes: true, container: true, tracks: [{index: 0, audio: 'decode', form: 'aac'}]}});
  expect(now()).toEqual([FILE, undefined]);
});

test('another one: at once in the same file; through the server only what this box does not take; and back to the file', async () => {
  await open(dubbed);
  await loads(1);
  await runs(100);
  await choose(2);
  expect(now()).toEqual([FILE, 2]);
  await choose(3);
  expect(now()[0]).toMatch(/hls\/f1\/\d+\/index\.m3u8\?v=copy&a=3/);
  expect(now()[1]).toBeUndefined();
  await loads(0, 1);
  await runs(5);
  await choose(1);
  expect(now()).toEqual([FILE, 1]);
  expect(from()).toBeGreaterThan(90000); // (at the same second, not at the beginning)
});

test('the player gives another sound than was asked for, or sees other sounds in the file: the server’s copy', async () => {
  await open(dubbed);
  await loads(0);
  expect(now()[0]).toMatch(/v=copy&a=1/);
});
test('…or sees other sounds in the file', async () => {
  await open(dubbed);
  await loads(1, 4);
  expect(now()[0]).toMatch(/v=copy&a=1/);
});

// the picture is there and seconds of film are, and nothing moves: the clock of a film is its sound
const standsStill = async () => {
  await act(async () => mockVideo.props.onReadyForDisplay());
  for (let i = 0; i < 6; i++) {
    await report(0);
    await wait(1000);
  }
};
const without = {...play, tracks: [{index: 0, audio: 'passthrough', form: 'ac3'}, {index: 1, audio: 'convert', best: 0}, ...play.tracks.slice(2)]};

test('an amplifier that does not take the sound: another sound of the same file, never another picture', async () => {
  let asked = 0;
  await open(dubbed, {}, () => ({...dubbed, play: asked++ ? without : play}));
  await loads(1);
  await standsStill();
  expect(now()[0]).toMatch(/stream\/file\/f1\?g=/);
  expect(now()[1]).toBe(0);
});
test('…and when nothing of it fits, the copy with its sound made to fit', async () => {
  let asked = 0;
  const one = {...film, play: {...play, form: 'truehd', tracks: [{index: 0, audio: 'passthrough', form: 'truehd'}]}};
  await open(one, {}, () => (asked++ ? {...one, play: {...play, mode: 'remux', audio: 'convert', tracks: [{index: 0, audio: 'convert'}]}} : one));
  await loads(0, 1);
  await standsStill();
  expect(now()[0]).toMatch(/hls\/f1\/\d+\/index\.m3u8\?v=copy/);
});

// Dolby Digital made by the server, for a TV that takes it
const kept = () => require('@react-native-async-storage/async-storage').__store as Map<string, string>;
let turn = 0;
const madeDolby = async () => {
  Object.assign(NativeModules.AuroraAv as object, {getCapabilities: async () => ({passthrough: ['ac3'], maxChannels: 8}), watchOutputs: () => {}});
  const told: string[][] = [];
  await reportCaps(async r => (told.push((r as {audio: {passthrough: string[]}}).audio.passthrough), {}), `http://srv/${++turn}`); // (another server: the box is asked anew)
  await open({...film, play: {...play, mode: 'remux', audio: 'convert', tracks: [{index: 0, audio: 'convert'}]}});
  expect(now()[0]).toContain('&snd=dd');
  await loads(0, 1);
  return told;
};
test('Dolby made by the server came through: the times it stood still before are forgotten', async () => {
  kept().set('aurora.av.hung', '{"ac3":2}');
  await madeDolby();
  await runs(0);
  for (let i = 5; i <= 36; i++) await report(i);
  expect(kept().get('aurora.av.hung')).toBe('{}');
});
test('…"Surround sound" switched on again on the phone meanwhile: this player is still built for stereo, and gets it', async () => {
  await madeDolby();
  setPassthrough(false);
  await loads(-1, 1);
  expect(now()[0]).toContain('v=copy&snd=mc');
});
test('…or the soundbar has gone: the same without it, and nothing is held against it', async () => {
  const told = await madeDolby();
  Object.assign(NativeModules.AuroraAv as object, {getCapabilities: async () => ({passthrough: [], maxChannels: 8})});
  await loads(-1, 1);
  expect(now()[0]).toContain('v=copy&snd=mc');
  expect(told).toEqual([['ac3'], []]);
  expect(kept().get('aurora.av.lies') || '').not.toContain('"ac3"');
});
test('…it stands still (the amplifier may be off): the same without it, and it is tried again another day', async () => {
  const told = await madeDolby();
  await act(async () => mockVideo.props.onReadyForDisplay());
  for (let i = 0; i < 30; i++) {
    await report(0);
    await wait(1000);
  }
  expect(now()[0]).toContain('v=copy&snd=mc');
  expect(told).toEqual([['ac3'], []]);
  expect(kept().get('aurora.av.hung')).toBe('{"ac3":1}');
  expect(kept().get('aurora.av.lies') || '').not.toContain('"ac3"');
});

// an old DivX in an MKV: the server knows its kind by one name, the player by another it has no decoder for
test('a picture nothing here decodes: the server’s encode, not its sound over a black screen', async () => {
  await open(dubbed);
  const tracks = {duration: 6000, audioTracks: Array.from({length: 5}, (_, i) => ({selected: i === 1})), videoTracks: [{width: 640, height: 480}]};
  await act(async () => mockVideo.props.onLoad({...tracks, naturalSize: {orientation: 'square'}}));
  await settle();
  expect(now()[0]).toMatch(/hls\/f1\/\d+\/index\.m3u8\?v=h264&a=1/);
  await act(async () => mockVideo.props.onLoad({...tracks, naturalSize: {width: 640, height: 480}}));
  await settle();
  expect(now()[0]).toContain('v=h264');
});
test('…one that is decoded stays the file', async () => {
  await open(dubbed);
  await act(async () => mockVideo.props.onLoad({duration: 6000, audioTracks: Array.from({length: 5}, (_, i) => ({selected: i === 1})), videoTracks: [{width: 640, height: 480}], naturalSize: {width: 640, height: 480}}));
  await settle();
  expect(now()).toEqual([FILE, 1]);
});

test('one made overnight carries the film’s channels beside the stereo', async () => {
  const own = {mode: 'direct', audio: 'decode', decodes: true, container: true, tracks: [{index: 0, audio: 'decode', form: 'aac', best: 1}, {index: 1, audio: 'passthrough', form: 'ac3'}]};
  await open({...film, play: {mode: 'remux', audio: 'convert', decodes: true, container: true, tracks: [{index: 0, audio: 'convert'}]}, prepared: {url: '/stream/prepared/f1?k=copy', kind: 'copy', audioIndex: 0, play: own}});
  expect(now()).toEqual(['http://srv/stream/prepared/f1?k=copy', 1]);
});

test('the menu tells two tracks of one language apart', async () => {
  await open(dubbed);
  await loads(1);
  await runs(10);
  await key('up');
  expect(said()).toContain('Original · Dolby Atmos 5.1');
  expect(said()).toContain('Hebrew Dolby Digital 5.1');
});
