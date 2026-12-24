// Names in order and times in words are made without a collator or a formatter for each of them
// (Hermes builds one inside every localeCompare and every toLocale…String): src/listOrder.ts, src/when.ts.
import {byName} from '../../src/listOrder';
import {pickerOrder} from '../../src/householdRecs';
import {endsWords, setClock24, sinceWords} from '../../src/when';

const costly = () => {
  const made = {n: 0};
  const lc = String.prototype.localeCompare;
  jest.spyOn(String.prototype, 'localeCompare').mockImplementation(function (this: string, ...a: any) {
    made.n++;
    return lc.apply(this, a);
  });
  for (const k of ['toLocaleDateString', 'toLocaleTimeString'] as const) {
    const was = Date.prototype[k] as (...a: any) => string;
    jest.spyOn(Date.prototype, k).mockImplementation(function (this: Date, ...a: any) {
      made.n++;
      return was.apply(this, a);
    });
  }
  const {DateTimeFormat} = Intl;
  jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(((...a: any) => (made.n++, new DateTimeFormat(...a))) as never);
  return made;
};
afterEach(() => jest.restoreAllMocks());

test('sixty people by name', () => {
  const people = Array.from({length: 63}, (_, i) => ({id: `p${i}`, name: ['Noa', 'אבי', 'Émile', 'emma', 'Zoe', ''][i % 6] + ((i * 37) % 63)}));
  const want = [...people].sort((a, b) => a.name.localeCompare(b.name));
  const made = costly();
  expect(pickerOrder(people, new Map()).rest.map(p => p.id)).toEqual(want.map(p => p.id));
  expect([...people].sort((a, b) => byName(a.name, b.name))).toEqual(want);
  expect(byName(null, 'a')).toBeLessThan(0);
  expect(made.n).toBe(0);
});

test('the day something was watched, in the words it had', () => {
  const now = new Date(2026, 11, 23, 20, 0).getTime();
  const old = (at: number) => {
    const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86400000);
    return days < 7 ? `on ${new Date(at).toLocaleDateString('en', {weekday: 'long'})}` : `in ${new Date(at).toLocaleDateString('en', {month: 'long', year: 'numeric'})}`;
  };
  const ats = [2, 3, 4, 5, 6, 61, 90, 120, 150, 180, 210, 240, 270, 300, 330, 360, 700].map(d => new Date(2026, 11, 23 - d, 23, 59).getTime());
  const want = ats.map(old);
  const made = costly();
  expect(ats.map(at => sinceWords(at, now))).toEqual(want);
  expect(made.n).toBe(0);
});

test('when it ends, said over and over: one formatter for each way the clock reads', () => {
  const at = new Date(2026, 11, 22, 20, 0).getTime();
  const made = costly();
  const said = (on?: boolean) => {
    setClock24(on);
    // ("00:35" or "0:35", as the language of the machine writes it)
    return [0, 1, 2, 3].map(h => endsWords(9300, at + h * 3600000).replace(' 00:', ' 0:').replace(' 01:', ' 1:'));
  };
  expect(said(true)).toEqual(['ends 22:35', 'ends 23:35', 'ends 0:35', 'ends 1:35']);
  expect(said(false)[0]).toMatch(/^ends 10:35 PM$/i);
  said(undefined);
  expect(made.n).toBeLessThanOrEqual(3);
});
