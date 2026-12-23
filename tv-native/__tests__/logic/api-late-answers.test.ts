// An answer that was long on its way: it speaks of who was here when it was asked for, not of who is here now.
import {api, audienceOf, onAudienceChange, onPasswordResetRequired, onSigninRequired, setActiveProfile, setBaseUrl, setSession, setToken} from '../../src/api';
import {queue, resetXhr, sent} from './fake-xhr';

const heard: string[] = [];
let now = 5_000_000;
let clock: jest.SpyInstance;
beforeEach(() => {
  resetXhr();
  heard.length = 0;
  now += 10_000; // past the once-per-burst window of the test before
  clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
  setBaseUrl('http://tv.test');
  onSigninRequired(o => heard.push(o.signedOut ? 'signin:signedOut' : 'signin'));
  onPasswordResetRequired(id => heard.push(`reset:${id}`));
});
afterEach(() => {
  clock.mockRestore();
  onSigninRequired(null);
  onPasswordResetRequired(null);
  onAudienceChange(null);
  setSession(null);
  setToken(null);
  setActiveProfile(null);
});

const refused = (o: object) => ({status: 401, body: JSON.stringify({error: 'sign in first', signinRequired: true, ...o})});

test('the refusal of an ended sign-in does not end the one that came after it', async () => {
  setSession('old');
  setToken('old-token');
  queue({...refused({}), after: 20}, {...refused({signedOut: true}), after: 40});
  const late = [api.taste('p1'), api.watchHistory('p1')].map(p => p.catch(e => e));
  // signed in again meanwhile
  setSession('new');
  setToken('new-token');
  expect(await Promise.all(late)).toMatchObject([{status: 401, signinRequired: true}, {status: 401, signedOut: true}]);
  expect(sent.map(s => s.headers['X-Session'])).toEqual(['old', 'old']);
  expect(heard).toEqual([]);
  // the new one refused: that is said, at once
  queue(refused({}));
  await api.taste('p1').catch(() => {});
  expect(heard).toEqual(['signin']);
});

test('the refusal of the credentials before the new password does not ask for a new password again', async () => {
  setSession('restricted');
  setToken('restricted-token');
  queue({...refused({passwordResetRequired: true, profileId: 'p1'}), after: 20});
  const late = api.taste('p1').catch(e => e);
  setToken('fresh-token');
  setSession('fresh');
  expect(await late).toMatchObject({status: 401, passwordResetRequired: true});
  expect(heard).toEqual([]);
});
