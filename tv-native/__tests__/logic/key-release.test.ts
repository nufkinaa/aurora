// A global key handler never acts on the RELEASE of the press that moved
// focus to where it is now (src/focus.ts pressMovedFocus): JS hears a D-pad
// key that moved something when it comes up, Android moved focus when it went down, so a handler
// that asks "is focus on the top row / at the edge?" is answered about the
// place the press ARRIVED at — and one press moves twice (UP from the second
// row of Search's grid went through the top row and on to the pills).
//
// Every file that listens to the remote globally asks pressMovedFocus(), or
// is listed here with the reason it does not need to.
declare const __dirname: string;
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '../../src');

const EXEMPT: Record<string, string> = {
  'focus.ts': 'the hook itself',
  'playback/parts/keys.ts': 'acts on what was pressed, never on where focus is',
  'screens/Calendar.tsx': 'rewind / fast-forward turn the month: acts on what was pressed, never on where focus is (and neither key moves focus)',
};

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, {withFileTypes: true}).flatMap((e: {name: string; isDirectory: () => boolean}) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'assets' ? [] : walk(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });

const listeners: Record<string, string> = {};
for (const file of walk(SRC)) {
  const text: string = fs.readFileSync(file, 'utf8');
  if (/\buseTV(?:Keys|EventHandler)\(/.test(text)) listeners[path.relative(SRC, file).split(path.sep).join('/')] = text;
}

test('every file that listens to the remote asks pressMovedFocus(), or says why not', () => {
  expect(Object.keys(listeners).length).toBeGreaterThan(5);
  const bare = Object.keys(listeners).filter(f => !(f in EXEMPT) && !/pressMovedFocus\(/.test(listeners[f]));
  expect(bare).toEqual([]);
  expect(Object.keys(EXEMPT).filter(f => !(f in listeners))).toEqual([]);
});
