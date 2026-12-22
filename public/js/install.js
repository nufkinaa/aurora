// "Get Aurora" (public/install.html). Everything is on the page without this
// file; it adds the codes to scan, the window of its own where the browser
// offers one, and the stars.
import { qrSvg } from "./qr.js";
import { startSky } from "./sky.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

// the address as this browser reached the server (the page has the server's guess)
for (const at of $$("b[data-path], strong[data-path]")) at.textContent = location.host + at.dataset.path;

// a line's code is drawn when the line opens
for (const way of $$("details.way")) {
  way.addEventListener("toggle", () => {
    const box = way.querySelector(".qr:empty");
    if (!box || !way.open) return;
    const url = location.origin + box.dataset.path;
    try { box.innerHTML = qrSvg(url, { label: `QR code for ${url}` }); } catch { box.remove(); }
  });
}

// /install#tv opens the TV's line
const open = () => {
  const way = /^#\w+$/.test(location.hash) && $(`details.way${location.hash}`);
  if (!way || !way.offsetParent) return;
  way.open = true;
  way.scrollIntoView({ block: "start" });
};
addEventListener("hashchange", open);
open();

// Chrome and Edge offer to give the website a window of its own
let offer = null;
const own = $("#own-window");
const ready = (e) => { offer = e; own.hidden = !e; $("#own-how").hidden = !!e; };
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); ready(e); });
own.addEventListener("click", async () => {
  offer.prompt();
  const { outcome } = await offer.userChoice.catch(() => ({}));
  ready(null);
  if (outcome === "accepted") $("#own-how").textContent = "Aurora now has a window of its own.";
});

// a remote starts on the button
if (document.documentElement.dataset.device === "tv") $("#tv-get")?.focus({ preventScroll: true });

// the page's own sky, now with its stars (js/sky.js)
const still = $(".sky");
startSky();
still.remove();
