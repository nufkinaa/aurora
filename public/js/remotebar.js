// A TV of yours is playing: a slim bar above the dock (in the corner on a computer) with what
// and where, a pause, and a press that opens the remote.
import { el, icons, toast } from "./ui.js";
import { onDevices, onDeviceState, getDevices, command } from "./remote.js";
import { navigate } from "./router.js";

let bar = null;
let device = null;

const make = () => {
  const pic = el("img", { alt: "", decoding: "async" });
  const what = el("b", { dir: "auto" });
  const where = el("small", { dir: "auto" });
  const go = el("button", { type: "button", class: "tvbar-go focusable", "data-ui": "tvbar.open", onclick: () => navigate(`#/remote/${encodeURIComponent(device.deviceId)}`) }, el("span", { class: "tvbar-pic", html: icons.tv }, pic), el("span", { class: "tvbar-words" }, what, where));
  const pause = el("button", {
    type: "button", class: "icon-btn focusable", "data-ui": "tvbar.playpause",
    onclick: async () => {
      const was = device.state.now.paused;
      paintPause(!was);
      const r = await command(device.deviceId, "toggle");
      if (!r.ok) { paintPause(was); toast(r.message || "That didn't work"); }
    },
  });
  const paintPause = (paused) => { pause.innerHTML = paused ? icons.play : icons.pause; pause.setAttribute("aria-label", paused ? "Play" : "Pause"); };
  bar = el("aside", { class: "tvbar", "aria-label": "On your TV" }, go, pause);
  bar.paint = () => {
    const n = device.state.now;
    what.textContent = n.showTitle || n.title || "";
    where.textContent = `${n.paused ? "Paused on" : "On"} ${device.name}`;
    const src = n.poster || n.backdrop || "";
    if (pic.getAttribute("src") !== src) { pic.hidden = !src; if (src) pic.src = src; }
    paintPause(!!n.paused);
  };
};

// (not over the remote itself, nor on a page that is a film)
const paint = () => {
  device = /^#\/(remote|play|party)/.test(location.hash) ? null : getDevices().find((d) => d.mine && d.state && d.state.now && d.state.appState !== "background") || null;
  if (device) {
    if (!bar) make();
    bar.paint();
    if (!bar.isConnected) document.body.append(bar);
  } else if (bar) bar.remove();
  document.documentElement.classList.toggle("tv-on", !!device);
};

export const start = () => {
  onDevices(paint);
  onDeviceState(paint);
  addEventListener("hashchange", paint);
  paint();
};
