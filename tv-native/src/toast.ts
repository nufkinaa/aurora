// App-wide toasts (the site's ui.js toast()), for the moments that happen
// outside a screen's own UI: a party member joining, a download landing, a
// report sent. The Toasts component in components/Overlays.tsx draws them.
import {useEffect, useState} from 'react';
import {isPhone} from './formFactor';
import {trail} from './trail'; // [report trail] the words of every toast shown

// `action`: one press on the toast itself (the phone's Undo after a Remove — the TV draws
// toasts without it: components/UndoBtn.tsx)
export type ToastAction = {label: string; onPress: () => void};
/** How long an Undo stands. (With the remote it is a press to get to and a press to do it: UndoBtn.) */
export const UNDO_MS = isPhone() ? 5200 : 9000;
export type UndoOf = {undo: () => void};
type Toast = {id: number; text: string; action?: ToastAction};
let list: Toast[] = [];
let nextId = 1;
const subs = new Set<(t: Toast[]) => void>();
const emit = () => {
  for (const fn of subs) fn(list);
};

const put = (text: string, ms: number, action?: ToastAction) => {
  trail('toast', {m: text});
  const t: Toast = {id: nextId++, text, ...(action ? {action} : {})};
  list = [...list.slice(-2), t]; // never more than three stacked
  emit();
  setTimeout(() => {
    list = list.filter(x => x.id !== t.id);
    emit();
  }, ms);
  return t.id;
};
export const showToast = (text: string, ms = 3800, action?: ToastAction) => void put(text, ms, action);

/** Says what was done, with a way back. Its message goes with the Undo that was pressed: it is no longer true. */
export const showUndo = (text: string, back: () => void): UndoOf => {
  const id = put(text, UNDO_MS, {label: 'Undo', onPress: back});
  return {
    undo: () => {
      dropToast(id);
      back();
    },
  };
};

export const useToasts = () => {
  const [state, setState] = useState(list);
  useEffect(() => {
    subs.add(setState);
    return () => {
      subs.delete(setState);
    };
  }, []);
  return state;
};

/** Take a toast down now (its action was pressed). */
export const dropToast = (id: number) => {
  list = list.filter(x => x.id !== id);
  emit();
};
