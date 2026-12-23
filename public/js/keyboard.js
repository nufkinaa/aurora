// A phone's keyboard lies over the page, and only the visual viewport is told. While it is up a
// dialog stands on it (html.keys-up, css/n/kit.css), so the field it opened with is seen: focus()
// from a script does not bring one into view by itself.
const LEAST = 120; // (less than this is one of the browser's own bars)
const ROOM = 260; // less left over it (a phone on its side): the phone scrolls to the field by itself
const vv = typeof window !== "undefined" && window.visualViewport;

let was = 0;
const tell = () => {
  const root = document.documentElement;
  const keys = vv.scale > 1.05 ? 0 : root.clientHeight - vv.height;
  const covered = keys < LEAST || vv.height < ROOM ? 0 : Math.max(0, Math.round(keys - vv.offsetTop)); // (offsetTop: what the phone has scrolled away already)
  if (covered === was) return;
  was = covered;
  root.classList.toggle("keys-up", covered > 0);
  root.style.setProperty("--keys", `${covered}px`);
};
if (vv) for (const t of ["resize", "scroll"]) vv.addEventListener(t, tell);
