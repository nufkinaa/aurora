// What the TV build tells Android and its tools. These read the build files as text.
export {};
declare const __dirname: string;
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');
const read = (p: string) => (fs.readFileSync(path.join(ROOT, p), 'utf8') as string).replace(/\r\n/g, '\n');

test('a remote that falls asleep, an HDR change or another resolution does not make the activity anew (the film would end)', () => {
  const kept = read('android/app/src/main/AndroidManifest.xml').match(/android:configChanges="([^"]+)"/)![1].split('|');
  expect(kept).toEqual(expect.arrayContaining(['keyboard', 'keyboardHidden', 'navigation', 'touchscreen', 'colorMode', 'uiMode', 'screenSize', 'density']));
  // MainActivity.onCreate counts on a new activity when the font size changes
  expect(kept).not.toContain('fontScale');
});

describe('what is compiled ahead (baseline-prof.txt)', () => {
  const rules = read('android/app/src/main/baseline-prof.txt').split('\n').filter(l => l && l[0] !== '#');
  const methods = rules.filter(l => l.includes('->'));

  test('every line of methods has an H: Android compiles no others', () => {
    expect(methods.length).toBeGreaterThan(1000);
    expect(methods.filter(l => !/^HS?PL/.test(l))).toEqual([]);
  });

  test('no line is a name cut off so short that it takes in a whole library', () => {
    const name = (l: string) => l.replace(/^[HSP]*L/, '').replace(/(->.*|;)$/, '');
    expect(rules.map(name).filter(n => !n.includes('/'))).toEqual([]);
  });

  test('every kind of film and trailer starts compiled', () => {
    for (const p of ['exoplayer/hls', 'exoplayer/dash', 'exoplayer/source/chunk', 'extractor/mp4', 'extractor/mkv', 'extractor/ts', 'extractor/text'])
      expect(methods).toContain(`HPLandroidx/media3/${p}/**->**(**)**`);
    for (const c of ['androidx/media3/exoplayer/ExoPlayerImpl', 'com/brentvatne/exoplayer/ReactExoplayerView'])
      expect(methods.some(l => /^HS?PL/.test(l) && l.includes(`L${c}**`))).toBe(true);
  });
});

test('with the shrinker on, nothing that is found by its name is taken out', () => {
  const g = read('android/app/build.gradle');
  if (!/def enableProguardInReleaseBuilds = true/.test(g)) return;
  const r = read('android/app/proguard-rules.pro');
  expect(r).toMatch(/^-dontobfuscate$/m);
  expect(r).toMatch(/^-keep class com\.auroratv\.\*\* \{ \*; \}$/m);
  expect(r).toMatch(/^-keep class org\.mozilla\.javascript\.\*\* \{ \*; \}$/m);
  // NewPipeExtractor's protobuf messages read their fields by name: "Field key_ not found"
  expect(r).toMatch(/^-keepclassmembers class \* extends com\.google\.protobuf\.GeneratedMessageLite \{ <fields>; \}$/m);
});

test('"Surround sound" switched off: the sound output is not told the TV\'s own capabilities', () => {
  const stereo = read('patches/react-native-video+6.19.2.patch').split('aurora.audio.passthrough", "1"')[1];
  // made with a context, media3 1.8 drops the capabilities it is given and asks the TV: Dolby went out as it is
  expect(stereo).toMatch(/^[^;]*;\n\+ *\}\n\+ *return new androidx\.media3\.exoplayer\.audio\.DefaultAudioSink\.Builder\(\)\n/);
});
