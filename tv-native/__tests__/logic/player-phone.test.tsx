// The phone draws its own controls over the same player: a touch brings them, every menu opens and Back
// closes it, and the cards say what the film has to say.
import {act} from 'react-test-renderer';

jest.mock('../../src/formFactor', () => ({isPhone: () => true, appId: () => 'phone', markPhone: () => {}}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));
jest.mock('../../src/phone/ui/Icon', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/phone/ui/GlassRim', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/phone/remote/PlayOnTvSlot', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/phone/player/PhoneGestures', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/phone/ui/Tap', () => {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement('Tap', p, p.children as never)};
});
import {back, episode, film, having, mockServer, mockVideo, nav, next, open, press, report, said, start, wait} from './player-rig';

const act_ = (fn: () => void) => act(async () => fn());

test('a touch brings the controls; each menu opens, and Back closes it', async () => {
  await open(film);
  await start();
  expect(said()).toContain('Dune');
  await act_(() => having('onTap').onTap());
  expect(said()).not.toContain('Dune');
  await act_(() => having('onTap').onTap());
  for (const [m, words] of [
    ['cc', 'SUBTITLE TIMING'],
    ['speed', '1.25×'],
    ['settings', 'Report a problem'],
    ['party', 'WATCH TOGETHER'],
  ]) {
    await act_(() => having('onMenu').onMenu(m));
    expect(said()).toContain(words);
    await back();
    expect(said()).not.toContain(words);
  }
  await act_(() => having('onToggle').onToggle());
  expect(mockVideo.props.paused).toBe(true);
});

test('skip intro is a button, and the next episode a card that counts', async () => {
  mockServer.nextEpisode = next;
  mockServer.introAuto = {intro: {start: 20, end: 80}, credits: {start: 2900}};
  await open(episode);
  await start(20);
  await press('Skip intro');
  await wait(600);
  expect(mockVideo.seeks.pop()).toBe(80);
  await report(2901);
  expect(said()).toContain('NEXT EPISODE');
  await wait(9000);
  expect(nav.replace).toHaveBeenCalledWith('Player', expect.objectContaining({id: 'e5'}));
});

test('the end of a film leaves nothing standing', async () => {
  await open(film);
  await start(5890);
  await act_(() => mockVideo.props.onEnd());
  await wait(500);
  expect(said()).not.toContain('How was it?');
  expect(nav.goBack).toHaveBeenCalled();
});

test('a film that cannot be opened says so, with Try again', async () => {
  await open({id: 'x', title: 'Lost'}, {}, () => Promise.reject(new Error('gone')));
  expect(said()).toMatch(/Try again/);
});
