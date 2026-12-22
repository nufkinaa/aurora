// The phone's Settings: what it makes of the server's answers, and the choices it shares with the TV.
import {OfflineQuality, sizeChosen, SIZES} from '../../src/phone/offline/rules';
import {groupDevices, photoAnswer, SessionRow} from '../../src/phone/settings/rules';
import {canTry, earlierFor, nowFor} from '../../src/news';

const at = (h: number) => 1_800_000_000_000 + h * 3600_000;
const web = (key: string, browser: string, os: string, h: number, current = false): SessionRow => ({key, kind: 'web', current, lastSeenAt: at(h), device: {browser, os, device: 'Other'}});

describe('the devices signed in as you', () => {
  test('one line per device, this one first, then the one used last', () => {
    const list = groupDevices([web('a', 'Chrome', 'Windows', 1), {key: 'b', kind: 'tv', lastSeenAt: at(5)}, web('c', 'Chrome', 'Windows', 3), {key: 'd', kind: 'phone', current: true, lastSeenAt: at(0), device: {os: 'Android'}}]);
    expect(list.map(d => d.label)).toEqual(['Aurora app on Android', 'Aurora on a TV', 'Chrome on Windows']);
    expect(list[2]).toEqual({label: 'Chrome on Windows', keys: ['a', 'c'], at: at(3), current: false});
  });
  test('this device is never one of those that can be signed out', () => {
    const [mine] = groupDevices([web('a', 'Chrome', 'Windows', 1), web('here', 'Chrome', 'Windows', 2, true)]);
    expect(mine.current).toBe(true);
    expect(mine.keys).toEqual(['a']);
  });
  test('a device the server knows little of still has a name', () => {
    expect(groupDevices([{key: 'a'}])[0].label).toBe('Another device');
    expect(groupDevices([{key: 'a', device: {browser: 'Other', os: 'Other', device: 'Other'}}])[0].label).toBe('Another device');
    expect(groupDevices([{key: 'a', device: {browser: 'Safari', os: 'Other', device: 'iPhone'}}])[0].label).toBe('Safari on iPhone');
    expect(groupDevices([{key: 'a', kind: 'phone'}])[0].label).toBe('Aurora app');
  });
});

test('the picture an upload answers with', () => {
  expect(photoAnswer('{"ok":true,"profile":{"id":"a","avatarImage":"/avatars/a.jpg?v=1"}}')).toBe('/avatars/a.jpg?v=1');
  for (const nothing of ['{"ok":true,"profile":{"id":"a","avatarImage":null}}', '{"ok":true}', 'not json', '']) expect(photoAnswer(nothing)).toBeNull();
});

test('every size a download was ever kept at has its line, and a phone that asks has none', () => {
  const of = (q: string) => sizeChosen(q as OfflineQuality)?.id;
  expect(SIZES.map(s => of(s.id))).toEqual(SIZES.map(s => s.id));
  expect(of('1080')).toBe('original');
  expect(of('ask')).toBeUndefined();
});

test("What's new: three things, the older ones each in this app's words, none that sends a child to choose with others", () => {
  for (const on of ['tv', 'phone'] as const) {
    expect(nowFor(on)).toHaveLength(3);
    const titles = earlierFor(on).map(t => t.title);
    expect(new Set(titles).size).toBe(titles.length);
  }
  expect(canTry({to: 'GroupPick'}, true)).toBe(false);
  expect(canTry({to: 'GroupPick'}, false)).toBe(true);
  expect(canTry({}, false)).toBe(false);
});
