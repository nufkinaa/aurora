// "Dana is watching Heat. Come along?", pressed: into it, or why not.
jest.mock('../../src/realtime', () => {
  const hears: Record<string, (d: object) => void> = {};
  return {
    ...jest.requireActual('../../src/realtime'),
    hears,
    onSocketOpen: () => () => {},
    onMessage: (type: string, fn: (d: object) => void) => {
      hears[type] = fn;
      return () => {};
    },
  };
});
jest.mock('../../src/formFactor', () => ({...jest.requireActual('../../src/formFactor'), isPhone: () => true}));
const mockPush = jest.fn();
jest.mock('../../src/rootNav', () => ({navRef: {isReady: () => false}, pushScreen: (...a: unknown[]) => mockPush(...a)}));
jest.mock('../../src/usage', () => ({track: () => {}}));
const mockToast = jest.fn();
jest.mock('../../src/toast', () => ({showToast: (...a: unknown[]) => mockToast(...a)}));

import {api} from '../../src/api';
import {startPartyInvites} from '../../src/partyInvite';

const {hears} = jest.requireMock('../../src/realtime') as {hears: Record<string, (d: object) => void>};
const no = (status: number) => Object.assign(new Error('no'), {status});
const join = async (party: () => Promise<unknown>) => {
  api.party = party as never;
  startPartyInvites();
  hears.party_invite({by: 'Dana', party: {code: 'K7M4', title: 'Heat'}});
  mockToast.mock.calls.pop()![2].onPress();
  await new Promise<void>(r => setImmediate(() => r()));
};
const said = () => mockToast.mock.calls.map(c => c[0]);

beforeEach(() => {
  mockToast.mockClear();
  mockPush.mockClear();
});

test('the party runs: into it', async () => {
  await join(async () => ({code: 'K7M4', item: {id: 'f1', title: 'Heat'}, members: []}));
  expect(mockPush).toHaveBeenCalledWith('Player', expect.objectContaining({id: 'f1', party: 'K7M4'}));
});

test('it has ended: that is what is said', async () => {
  await join(() => Promise.reject(no(404)));
  expect(said()).toEqual(['They stopped watching']);
});

test('nobody answered: nothing is said of the others, who may well be watching still', async () => {
  await join(() => Promise.reject(no(0)));
  await join(() => Promise.reject(no(502)));
  expect(said()).toEqual(["Can't reach Aurora. Try again.", "Can't reach Aurora. Try again."]);
});
