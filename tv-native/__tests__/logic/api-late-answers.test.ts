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

test('whom an answer was filtered for is noted for the profile it was asked as', async () => {
  onAudienceChange((who, said) => heard.push(`${who}:${said}`));
  setActiveProfile('child');
  queue({status: 200, body: '{"items":[]}', headers: {'X-Aurora-Kids': '7'}});
  await api.popular('child');
  expect(audienceOf('child')).toBe('kids:7');
  // the grown-up's list is still on its way when the child's profile is opened
  setActiveProfile('grown');
  queue({status: 200, body: '{"genres":[]}', after: 20});
  const late = api.catalogGenres('movie');
  setActiveProfile('child');
  await late;
  expect(audienceOf('child')).toBe('kids:7');
  expect(audienceOf('grown')).toBe('all');
  expect(heard).toEqual([]);
});

test('a 304 says it too: at rest there is hardly another answer', async () => {
  onAudienceChange((who, said) => heard.push(`${who}:${said}`));
  setActiveProfile('p7');
  queue({status: 200, etag: '"h"', body: '{"hero":[],"rows":[]}'});
  const home = await api.home('p7');
  // children mode was switched on elsewhere while nobody listened here, and nothing of this Home is over the age
  queue({status: 304, headers: {'X-Aurora-Kids': '7'}});
  expect(await api.home('p7')).toBe(home);
  expect(audienceOf('p7')).toBe('kids:7');
  expect(heard).toEqual(['p7:kids:7']);
  // and off again (an older server says nothing at all)
  queue({status: 304});
  await api.home('p7');
  expect(audienceOf('p7')).toBe('all');
});

test('/api/me, which no filter touches, does not say that a child became a grown-up', async () => {
  onAudienceChange((who, said) => heard.push(`${who}:${said}`));
  setActiveProfile('kid');
  queue({status: 200, body: '{"liked":[],"disliked":[]}', headers: {'X-Aurora-Kids': '7'}});
  await api.taste('kid');
  queue({status: 200, body: '{"authMode":"closed","user":{"profileId":"kid","kids":{"maxAge":7}}}'});
  await api.me();
  expect(audienceOf('kid')).toBe('kids:7');
  expect(heard).toEqual([]); // (heard: the app asks for every profile again)
});

test('/api/me is the first to hear that the account was put into children mode elsewhere: the app is told', async () => {
  onAudienceChange((who, said) => heard.push(`${who}:${said}`));
  setActiveProfile('p9');
  queue({status: 200, body: '{"liked":[],"disliked":[]}'});
  await api.taste('p9');
  queue({status: 200, body: '{"authMode":"closed","user":{"profileId":"p9","kids":{"maxAge":7}}}'});
  await api.me();
  // (and the next answer, filtered, is nothing new)
  queue({status: 200, body: '{"liked":[],"disliked":[]}', headers: {'X-Aurora-Kids': '7'}});
  await api.taste('p9');
  expect(heard).toEqual(['p9:kids:7']);
});
