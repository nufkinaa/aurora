// You: on a phone, what the menu behind your face holds on a computer.
import { el, viewWidth } from "../ui.js";
import { state } from "../state.js";
import { navigate } from "../router.js";
import { faceLines, voiceLine } from "../face.js";
import { onMessage } from "../ws.js";
import { untilLeave } from "../router.js";

export const renderYou = (root) => {
  if (viewWidth() > 760) return location.replace("#/preferences"); // (the menu behind the face has the rest)
  const p = state.profile || {};
  const list = el("div", { class: "you-lines" });
  const paint = () => {
    const kids = [];
    for (const l of faceLines({ page: true })) {
      if (!l) continue;
      if (l === "-") { if (kids.length && kids[kids.length - 1].tagName !== "HR") kids.push(el("hr")); continue; }
      kids.push(el("button", { type: "button", class: `line focusable${l.danger ? " danger" : ""}`, "data-ui": l.ui, onclick: () => (l.to ? navigate(l.to) : l.do()) },
        el("span", { class: "line-icon", "aria-hidden": "true", html: l.icon }),
        el("b", {}, l.label),
        l.note ? el("span", { class: "val" }, l.note) : l.dot ? el("i", { class: "menu-dot" }) : null));
    }
    list.replaceChildren(...kids);
  };
  paint();
  root.append(el("div", { class: "screen page-pad you" },
    el("header", { class: "you-head" },
      el("span", { class: "avatar big", style: p.avatarImage ? null : { background: p.color || "" } }, p.avatarImage ? el("img", { src: p.avatarImage, alt: "" }) : p.avatar || ""),
      el("h1", {}, p.name || "You")),
    list,
    state.profile && voiceLine()));
  addEventListener("aurora-news", paint);
  untilLeave(() => removeEventListener("aurora-news", paint));
};
