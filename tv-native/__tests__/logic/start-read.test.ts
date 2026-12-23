// What a start needs from the storage is set out for by the entry file, before the app itself is taken in
// (src/startRead.ts). A start in a process that lived on must not go by that first read.
const store: Map<string, string> = require('./async-storage-stub').__store;

import {clearProfileCaches} from '../../src/profileScope';
import {primedSnapshot, saveSnapshot, whenSnapshot} from '../../src/homeSnapshot';
import {readAhead, startRead} from '../../src/startRead';

test('the first start has what was read ahead, Home\'s copy with it; the next one reads again', async () => {
  store.set('aurora.profileId', 'p1');
  store.set('aurora.token', 't1');
  store.set('aurora.mustReset', 'p1');
  await saveSnapshot({v: 1, at: Date.now(), server: 'https://here', profileId: 'p1', audience: 'all', chars: 2, text: '{}'});
  const AsyncStorage = require('./async-storage-stub').default;
  const read = jest.spyOn(AsyncStorage, 'getItem');
  readAhead();
  await new Promise<void>(r => setTimeout(() => r(), 0));
  expect(primedSnapshot('p1')?.rec?.text).toBe('{}'); // (there before anybody asked)
  const n = read.mock.calls.length;
  const [s, , owed] = await startRead();
  expect([s.profileId, s.token, owed]).toEqual(['p1', 't1', 'p1']);
  expect(read.mock.calls.length).toBe(n);

  clearProfileCaches();
  store.set('aurora.profileId', 'p2');
  store.delete('aurora.mustReset');
  const [again, , none] = await startRead();
  expect([again.profileId, none]).toEqual(['p2', null]);
  expect((await whenSnapshot('p2')).rec).toBeNull();
});

test('in the release build the app is taken in right behind that read, not when its first page is asked for', () => {
  const {transformSync} = require('@babel/core');
  const {inlineRequiresPlugin} = require('metro-transform-plugins');
  const filename = `${__dirname}/../../index.js`;
  const own = {babelrc: false, configFile: false, filename};
  const {code} = transformSync(require('fs').readFileSync(filename, 'utf8'), {...own, presets: ['module:@react-native/babel-preset']});
  const lines: string[] = transformSync(code, {...own, plugins: [[inlineRequiresPlugin, {}]]}).code.split('\n');
  const read = lines.findIndex(l => l.includes('.readAhead)()'));
  expect(read).toBeGreaterThan(0);
  expect(lines[read + 1]).toMatch(/^require\(['"]\.\/App['"]\);$/);
});
