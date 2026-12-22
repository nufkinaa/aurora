// A short list in a dialog: one press picks and closes.
import { el, icons, openDialog } from "./ui.js";

// rows: [{ value, label, sub, end, icon, on, ui }]; first: the row the focus lands on; foot: an
// element under the rows. -> the picked value, or null when it is closed.
export const pickOne = ({ title, sub = null, rows, first = 0, foot = null }) => new Promise((resolve) => {
  let picked = null;
  const lines = rows.map((r) => el("button", {
    type: "button", class: "line focusable", "data-ui": r.ui || null, "aria-current": r.on ? "true" : null,
    onclick: () => { picked = r.value; dlg.close("ok"); },
  },
  r.icon ? el("span", { class: "line-icon", "aria-hidden": "true", html: r.icon }) : null,
  el("span", { class: "line-words" }, el("b", { dir: "auto" }, r.label), r.sub ? el("small", {}, r.sub) : null),
  r.end ? el("span", { class: "val" }, r.end) : r.on ? el("span", { class: "val done", "aria-hidden": "true", html: icons.check }) : null));
  const at = rows.findIndex((r) => r.on);
  const dlg = openDialog({ title, sub, size: "s", cls: "pick-one", body: [...lines, foot], focus: () => lines[at >= 0 ? at : first] || lines[0], onClose: () => resolve(picked) });
});
