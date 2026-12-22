// Keyboard shortcuts overlay ("?").
import { el, openDialog } from "../ui.js";

const SHORTCUTS = [
  ["Arrows", "Move around (D-pad on remotes)"],
  ["Enter", "Select / OK"],
  ["Esc / Back", "Go back, close menus"],
  ["Space, K", "Play or pause"],
  ["← →", "Back or forward 10 seconds; keep pressing to go faster"],
  ["S", "Skip the intro"],
  ["N", "Next episode"],
  ["C", "Subtitles and sound"],
  ["M", "Sound off or on"],
  ["F", "Full screen"],
  ["?", "This overlay"],
];

let open = false;

export const showShortcutsOverlay = () => {
  if (open) return;
  open = true;
  // (the one dialog layout, ui.js openDialog)
  const d = openDialog({
    title: "Keyboard shortcuts",
    size: "s",
    cls: "shortcuts-dialog",
    body: [
      el("div", { class: "shortcut-list" },
        SHORTCUTS.map(([key, desc]) =>
          el("div", { class: "shortcut-row" },
            el("kbd", {}, key),
            el("span", {}, desc)
          )
        )
      ),
    ],
    actions: [el("button", { type: "button", class: "btn focusable", onclick: () => d.close() }, "Close")],
    onClose: () => { open = false; },
  });
};
