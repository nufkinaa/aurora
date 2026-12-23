// The phone's sheet, and the one that asks for a code: what was chosen happens whatever is pressed while the
// sheet leaves; a code put right while the first was asked about is asked about itself.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => {
  const stub = jest.requireActual('./rn-stub.js');
  const TextInput = Object.assign((p: Record<string, unknown>) => jest.requireActual('react').createElement('Input', p), {State: {currentlyFocusedInput: () => null}});
  return {
    ...stub,
    Modal: 'Modal',
    ScrollView: 'ScrollView',
    TextInput,
    Keyboard: {addListener: () => ({remove: () => {}}), isVisible: () => true},
    useWindowDimensions: () => ({width: 390, height: 844, fontScale: 1}),
  };
});
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 24, bottom: 16, left: 0, right: 0})}));
function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
jest.mock('../../src/specs/AuroraSheetNativeComponent', () => mockHost('AuroraSheet'));
jest.mock('../../src/phone/ui/Btn', () => ({...mockHost('Btn'), IconBtn: mockHost('IconBtn').default}));
jest.mock('../../src/phone/ui/Icon', () => mockHost('Icon'));
jest.mock('../../src/phone/ui/Tap', () => mockHost('Tap'));
jest.mock('../../src/phone/ui/Pic', () => mockHost('Pic'));
jest.mock('../../src/phone/native', () => ({phoneNative: {haptic: () => {}}}));
jest.mock('../../src/party', () => ({resolvePartyRoute: async () => null}));
jest.mock('../../src/groupPickApi', () => ({groupApi: {}}));
jest.mock('../../src/useGroup', () => ({NOBODY: 'nobody', wrongOf: () => 'wrong'}));

import Sheet, {useCloseSheet} from '../../src/phone/ui/Sheet';
import {CodeSheet} from '../../src/phone/group/Sheets';

let r: TestRenderer.ReactTestRenderer;
const one = (name: string) => r.root.find(n => (n.type as unknown) === name).props;
const Inside = ({on}: {on: () => void}) => {
  const close = useCloseSheet();
  return React.createElement('Line', {onPress: () => close(on)});
};

test('Back pressed while the sheet leaves does not undo what was chosen in it', async () => {
  jest.useFakeTimers();
  const chosen = jest.fn();
  const closed = jest.fn();
  await act(async () => void (r = TestRenderer.create(<Sheet onClose={closed}><Inside on={chosen} /></Sheet>)));
  act(() => one('Line').onPress());
  act(() => one('Modal').onRequestClose());
  await act(async () => {
    one('AuroraSheet').onGone();
    jest.advanceTimersByTime(1);
  });
  expect(closed).toHaveBeenCalledTimes(1);
  expect(chosen).toHaveBeenCalledTimes(1);
  jest.useRealTimers();
});

test('a code put right while the first one is asked about is asked about too, and the first answer is not said', async () => {
  const asked: string[] = [];
  const answers: ((no: string | null) => void)[] = [];
  const join = (code: string) => (asked.push(code), new Promise<string | null>(done => answers.push(done)));
  await act(async () => void (r = TestRenderer.create(<CodeSheet join={join} onParty={() => {}} onClose={() => {}} />)));
  const type = (t: string) => act(async () => one('Input').onChangeText(t));
  await type('K7MQ');
  await type('K7M');
  await type('K7MR');
  expect(asked).toEqual(['K7MQ']);
  await act(async () => answers[0]('No room has this code'));
  expect(asked).toEqual(['K7MQ', 'K7MR']);
  expect(JSON.stringify(r.toJSON())).not.toContain('No room has this code');
  await act(async () => answers[1]('No room has this code'));
  expect(JSON.stringify(r.toJSON())).toContain('No room has this code');
});

// A field's own `autoFocus` asks for the keyboard before the sheet's window is there: the field had the light,
// and nothing to type with, until it was pressed.
test('no sheet leaves the keyboard to autoFocus', () => {
  const fs = require('fs');
  const path = require('path');
  const src = path.join(__dirname, '../../src/phone');
  const read = (f: string) => fs.readFileSync(path.join(src, f), 'utf8') as string;
  const sheets = (fs.readdirSync(src, {recursive: true}) as string[]).filter(f => /\.tsx$/.test(f) && /from '[./]+(ui\/)?Sheet'/.test(read(f)));
  expect(sheets.length).toBeGreaterThan(5);
  expect(sheets.filter(f => /\sautoFocus[\s=]/.test(read(f).replace(/^import.*$/gm, '')))).toEqual([]);
});
