// The focus the site moves by itself (a sheet opens, a menu closes, a list is
// drawn again) wears the ring only for who works with keys. With a mouse or a
// finger every sheet began with a white ring around its X.
let byKey = false;
if (typeof addEventListener === "function") {
  addEventListener("keydown", () => { byKey = true; }, true);
  addEventListener("pointerdown", () => { byKey = false; }, true);
}

export const withKeys = () => byKey;
export const land = (node) => node && node.focus(byKey ? { preventScroll: true } : { preventScroll: true, focusVisible: false });
