// A socket the server ended on purpose (an admin's kick, a ban) is not
// reconnected by itself. (An outage is: realtime-manners.test.ts.)
import {setBaseUrl} from '../../src/api';
import {FakeSocket} from './fake-socket';

import {connect, disconnect, isHalted, onMessage} from '../../src/realtime';

beforeEach(() => {
  jest.useFakeTimers();
  FakeSocket.all = [];
  setBaseUrl('http://tv.test');
});
afterEach(() => {
  disconnect();
  jest.useRealTimers();
});

test('kicked: the listeners hear the reason, and whether a new password is due, and nothing reconnects until connect() is called again', () => {
  const heard: unknown[] = [];
  const off = onMessage('kicked', d => heard.push([d.reason, d.reset]));
  connect();
  const sock = FakeSocket.all[0];
  sock.say({type: 'kicked', reason: 'Signed out by the admin', reset: true});
  sock.close(); // the server closes right after saying it
  expect(heard).toEqual([['Signed out by the admin', true]]);
  expect(isHalted()).toBe(true);
  jest.advanceTimersByTime(120000);
  expect(FakeSocket.all).toHaveLength(1); // no loop
  // the sign-in that follows opens a new one
  connect();
  expect(FakeSocket.all).toHaveLength(2);
  expect(isHalted()).toBe(false);
  off();
});

test('banned: the same - the app is told once and the door is not knocked on again', () => {
  const heard: string[] = [];
  const off = onMessage('banned', d => heard.push(String(d.reason)));
  connect();
  FakeSocket.all[0].say({type: 'banned', reason: 'no'});
  FakeSocket.all[0].close();
  jest.advanceTimersByTime(600000);
  expect(heard).toEqual(['no']);
  expect(FakeSocket.all).toHaveLength(1);
  off();
});

// ---- the forced reset on the socket (server 1.6.91)
test('password_reset_required: the app is told whose, and the socket is left as it is (the screen that goes up disconnects it)', () => {
  const heard: string[] = [];
  const off = onMessage('password_reset_required', d => heard.push(String(d.profileId)));
  connect();
  FakeSocket.all[0].say({type: 'welcome', clientId: 'c1'});
  FakeSocket.all[0].say({type: 'password_reset_required', profileId: 'p1'});
  expect(heard).toEqual(['p1']);
  expect(isHalted()).toBe(false);
  off();
});
