// Where a control stands: on the page itself (the sky, a picture) or on a pane
// (a card, a row, a sheet, a menu, a dialog). The website decides it from the
// control's ancestors (glass.css "One button, everywhere": a control on a pane
// wears --g-fill-on, the deeper tint, since there is no page under it to dim);
// here a pane says so once and every shared button, chip and field inside it
// reads it (theme.ts CTL).
import React, {createContext, useContext} from 'react';
import {CTL} from '../theme';

const OnPaneCtx = createContext(false);

/** Wrap what a pane holds: the controls inside take the pane's tint. */
export function OnPane({children}: {children?: React.ReactNode}) {
  return <OnPaneCtx.Provider value={true}>{children}</OnPaneCtx.Provider>;
}
/** True inside a pane. */
export const useOnPane = () => useContext(OnPaneCtx);
/** The body of a glass control here: the page's or the pane's. `on`: said by the caller. */
export const useCtlFill = (on?: boolean) => {
  const pane = useContext(OnPaneCtx);
  return (on == null ? pane : on) ? CTL.on : CTL.page;
};
