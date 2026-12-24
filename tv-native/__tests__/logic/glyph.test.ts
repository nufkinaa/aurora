// Every icon is written so that the native view can draw it (src/glyph.ts, ui/view/AuroraGlyphView.kt): a
// slip would be an empty square on somebody's screen.
import Tv from '../../src/components/Icon';
import {box, circle, square} from '../../src/glyph';
import Phone, {artOf} from '../../src/phone/ui/Icon';

const {readFileSync} = jest.requireActual('fs');
const {join} = jest.requireActual('path');

// what each letter of a path takes after it
const TAKES: Record<string, number> = {m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0};
const wrongIn = (d: string) => {
  if (!/^[Mm]/.test(d)) return 'does not begin with a move';
  for (const [, letter, rest] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const takes = TAKES[letter.toLowerCase()];
    const got = (rest.match(/-?(\d+\.?\d*|\.\d+)/g) || []).length;
    if (takes === undefined) return `${letter} is no command`;
    if (takes ? !got || got % takes : got) return `${letter} with ${got} numbers`;
    if (rest.replace(/-?(\d+\.?\d*|\.\d+)/g, '').replace(/[\s,]/g, '')) return `${letter}${rest}`;
  }
  return null;
};
const wrong = (art: string) => {
  for (const part of art.split('|')) {
    const [kind, says] = [part[0], part.slice(1)];
    if (kind === 't' ? says.split(' ').length < 5 : kind === 'm' ? says.split(' ').length !== 6 || /[^\d\s.-]/.test(says) : !'lfe'.includes(kind)) return part;
    if ('lfe'.includes(kind) && wrongIn(says)) return `${wrongIn(says)}: ${says}`;
  }
  return null;
};
type Drawn = {props: {art: string; ink: string; style: object}};
const drawn = (C: unknown, props: object) => (C as {type: (p: object) => Drawn}).type(props).props;
const namesIn = (file: string, from: RegExp, to: string) => {
  const s = readFileSync(join(__dirname, '../../src', file), 'utf8').replace(/\r/g, '');
  const at = s.search(from);
  return [...s.slice(at, s.indexOf(to, at)).matchAll(/^ {2}(\w+):/gm)].map(m => m[1]);
};

test("the TV's icons", () => {
  const names = namesIn('components/Icon.tsx', /const ART/, '\n};');
  expect(names.length).toBeGreaterThan(35);
  for (const name of names) expect([name, wrong(drawn(Tv, {name}).art)]).toEqual([name, null]);
});

test("the phone's icons, also where one is lit", () => {
  const names = [...namesIn('phone/ui/Icon.tsx', /const LINES/, '\n} as const'), ...namesIn('phone/ui/Icon.tsx', /const SOLID/, '\n} as const')];
  expect(names.length).toBeGreaterThan(50);
  for (const name of names) for (const on of [false, true]) expect([name, wrong(artOf(name as never, on))]).toEqual([name, null]);
  expect(artOf('search', true)).toBe('fM17.5 11a6.5 6.5 0 1 1 -13 0a6.5 6.5 0 1 1 13 0z|lM17.5 11a6.5 6.5 0 1 1 -13 0a6.5 6.5 0 1 1 13 0z|fm16 16 4.5 4.5|lm16 16 4.5 4.5');
});

test('a box, a circle; one size is one style', () => {
  expect(box(2, 4, 20, 13, 2)).toBe('M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1 -2 2h-16a2 2 0 0 1 -2 -2v-9a2 2 0 0 1 2 -2z');
  expect(wrongIn(circle(12, 12, 8.5))).toBeNull();
  expect(drawn(Phone, {name: 'plus', size: 20}).style).toBe(drawn(Tv, {name: 'plus', size: 20}).style);
  expect(square(20)).toEqual({width: 20, height: 20});
});
