// The app around its pages, for the tests of src/AppRoot.tsx: every page only says that it is up.
import React from 'react';
import {act} from 'react-test-renderer';
import type {RootUi} from '../../src/AppRoot';

export const rootUi = (up: (page: string) => void, own: object = {}) => {
  const page = (name: string) => () => (up(name), null);
  return {
    Frame: ({children}: {children?: React.ReactNode}) => <>{children}</>,
    Loading: page('loading'), Offline: page('offline'), Banned: page('banned'), Gate: page('gate'), SignIn: page('login'), NewPassword: page('reset'), Main: page('home'),
    ...own,
  } as unknown as RootUi;
};
/** What was started comes to its end (in real time). */
export const pass = (ms = 30) => act(async () => void (await new Promise<void>(r => setTimeout(() => r(), ms))));
