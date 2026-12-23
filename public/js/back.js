// The browser's Back (its button, a phone's swipe) while something lies over
// the page: it closes that, and the page stays. Every dialog, sheet and menu
// says so once, when it opens:
//   const letGo = holdBack(close);    close() → true when it stays open after all
//   letGo();                          it closed by itself (its X, Escape, a choice)
// Each holds one history entry, with the page's own address, so nothing moves
// under it.
const open = []; // [{ id, close }], the top one last
let seq = Date.now();
let spent = null; // the entry of something that has just closed, still on top
let timer = 0;
let going = null; // our own history.back() is on its way: the address it left from
let went = null; // a page opened before that step landed
let dropped = 0; // …and the step may never land
const waiting = [];

const idOf = () => (history.state && history.state.over) || null;
const put = (one) => {
  one.id = ++seq;
  const state = { ...(history.state || {}), over: one.id };
  // (a menu's line that opens a dialog: the dialog takes over the menu's entry)
  if (spent && spent === idOf()) history.replaceState(state, "");
  else history.pushState(state, "");
  spent = null;
  clearTimeout(timer);
};

const stepBack = () => { going = location.href; history.back(); };
const putWaiting = () => { for (const one of waiting.splice(0)) if (open.includes(one)) put(one); };

export const holdBack = (close) => {
  const one = { id: null, close };
  open.push(one);
  if (going) waiting.push(one);
  else put(one);
  return () => {
    const at = open.indexOf(one);
    if (at < 0) return; // Back closed it, and took its entry
    open.splice(at, 1);
    if (!one.id || one.id !== idOf()) return;
    spent = one.id;
    clearTimeout(timer);
    // (a moment later: what is chosen in a menu may open another page or sheet)
    timer = setTimeout(() => {
      if (spent && spent === idOf()) stepBack();
    }, 0);
  };
};

// Going to another page straight from a sheet: the page takes the place of
// the sheet's entry, so Back from there leads to where the sheet was opened.
export const goTo = (hash) => {
  if (spent && spent === idOf()) {
    clearTimeout(timer);
    spent = null;
    // (Safari leaves an entry its old state when only the # is replaced, WebKit
    // bug 94181: the page would pass for the sheet that closed, and be left again)
    history.replaceState(null, "");
    location.replace(hash);
  } else location.hash = hash;
};

// Loading the page again right after something closed: our step back would land
// on top of it and call it off, so that lands first.
export const reload = (tries = 50) => {
  if (tries && (going || (spent && spent === idOf()))) setTimeout(() => reload(tries - 1), 20);
  else location.reload();
};

if (typeof window !== "undefined" && window.addEventListener) {
  if (idOf()) history.replaceState({ ...history.state, over: null }, ""); // reloaded with a sheet open
  window.addEventListener("popstate", (e) => {
    if (going && location.href !== (went || going)) {
      // Another page was opened in the moment our step back needed: the step
      // lands after it and would undo it, so that page is opened again. (When
      // the browser dropped the step instead, there is nothing more to do.)
      clearTimeout(dropped);
      if (!went) {
        went = location.href;
        dropped = setTimeout(() => { going = went = spent = null; putWaiting(); }, 500);
        return;
      }
      const to = new URL(went).hash;
      going = went = spent = null;
      location.hash = to;
      return putWaiting();
    }
    const id = (e.state && e.state.over) || null; // (what the browser says it went to: see goTo)
    const mine = going;
    going = went = null;
    if (!mine) {
      const here = id ? open.findIndex((o) => o.id === id) : -1;
      // what lay above the entry we are on now is closed, the top one first
      for (const one of open.splice(here + 1).reverse()) {
        if (one.close() === true) { open.push(one); one.id = null; waiting.push(one); }
      }
    }
    spent = null;
    // an entry left behind by a sheet long closed: one further
    if (id && !open.some((o) => o.id === id) && !waiting.length) return stepBack();
    putWaiting();
  });
}
