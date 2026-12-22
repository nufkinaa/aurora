// What a report says about the client (reportFields.ts).
import {clientFields} from '../../src/reportFields';

const env = {tvVersion: '5.8.3', phoneVersion: '1.0.3', release: '9', model: 'MIBOX3', online: true, errors: ['x']};

test('the TV: kind and version, the shape every report has', () => {
  expect(clientFields({...env, phone: false})).toEqual({
    look: 'tv',
    viewport: 'tv',
    ua: 'Aurora TV 5.8.3 · Android 9 · MIBOX3',
    version: '5.8.3',
    online: true,
    errors: ['x'],
  });
});

test('the phone', () => {
  const c = clientFields({...env, phone: true, model: null, online: false});
  expect(c.look).toBe('phone');
  expect(c.version).toBe('1.0.3');
  expect(c.ua).toBe('Aurora for Android 1.0.3 · Android 9 · phone');
  expect(c.online).toBe(false);
});
