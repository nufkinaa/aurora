// The film's own sounds: the file is played whichever of them is heard, another one is there at once, and
// the server is asked only for what this box does not take (src/playback/way.ts, parts/stream.ts).
import {act} from 'react-test-renderer';
import {activePlayer} from '../../src/remote/player';
import {film, key, mockServer, mockVideo, open, report, said, settle} from './player-rig';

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
