// Keyboard shortcuts overlay ("?").
import { el, openDialog } from "../ui.js";

const SHORTCUTS = [
  ["Arrows", "Move around"],
  ["Enter", "Choose"],
  ["Esc", "Back, or close a menu"],
  ["Space K", "Play or pause"],
  ["← →", "10 seconds back or forward. Hold to go faster"],
  ["S", "Skip the intro"],
  ["N", "Next episode"],
  ["C", "Subtitles and sound"],
  ["M", "Sound off or on"],
  ["F", "Full screen"],
  ["?", "This list"],
];

let open = false;

export const showShortcutsOverlay = () => {
  if (open) return;
  open = true;
  // (the one dialog layout, ui.js openDialog)
  openDialog({
    title: "Keyboard shortcuts",
    size: "s",
    body: [
      el("dl", { class: "keys" }, SHORTCUTS.flatMap(([keys, does]) =>
        [el("dt", {}, keys.split(" ").map((k) => el("kbd", {}, k))), el("dd", {}, does)])),
    ],
    onClose: () => { open = false; },
  });
};
