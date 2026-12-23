// What the TV build tells Android and its tools. These read the build files as text.
export {};
declare const __dirname: string;
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');
const read = (p: string) => (fs.readFileSync(path.join(ROOT, p), 'utf8') as string).replace(/\r\n/g, '\n');

test('a remote that falls asleep or an HDR change does not make the activity anew (the film would end)', () => {
  const kept = read('android/app/src/main/AndroidManifest.xml').match(/android:configChanges="([^"]+)"/)![1].split('|');
  expect(kept).toEqual(expect.arrayContaining(['keyboard', 'keyboardHidden', 'navigation', 'touchscreen', 'colorMode', 'uiMode']));
  // MainActivity.onCreate counts on a new activity when the font size changes
  expect(kept).not.toContain('fontScale');
});
