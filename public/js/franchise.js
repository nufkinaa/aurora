// Franchise order on the website: what the franchise page (screens/franchise.js),
// a title's page (title/below.js) and the player's end card share.
// The server has the list, the rules and the words (src/media/franchises); the
// TV and the phone show the same (tv-native/src/franchiseRules.ts).

// Where a franchise entry (a page entry or the end card's) goes when pressed.
export const entryHref = (e) =>
  e.onServer
    ? `#/${e.onServer.type === "show" ? "show" : "movie"}/${encodeURIComponent(e.onServer.id)}`
    : `#/discover/${e.type === "show" ? "series" : "movie"}/${encodeURIComponent(e.imdbId)}`;

// The one action an entry offers, by what the server holds:
//   on the server: a film → Play, a show → Open
//   not on it:     a film → Save & watch (its title page, which presses its
//                  own Save & watch once — the person's press, carried over;
//                  never anything by itself), a show → Choose episode
export const entryAction = (e) => {
  if (e.onServer) {
    return e.type === "show"
      ? { kind: "open", label: "Open", href: entryHref(e) }
      : { kind: "play", label: "Play", href: `#/play/${encodeURIComponent(e.onServer.id)}` };
  }
  return e.type === "show"
    ? { kind: "choose", label: "Choose episode", href: entryHref(e) }
    : { kind: "save", label: "Save & watch", href: `#/discover/movie/${encodeURIComponent(e.imdbId)}?save=1` };
};
