// Where a subtitle is drawn. Chrome's cue boxes, through the user-agent shadow root: [{top, bottom}] in CSS px.
"use strict";
const cueBoxes = async (page) => {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
    const ids = [];
    const walk = (n) => {
      const a = n.attributes || [];
      const i = a.indexOf("pseudo");
      if (i >= 0 && a[i + 1] === "cue") ids.push(n.backendNodeId);
      for (const c of [...(n.children || []), ...(n.shadowRoots || [])]) walk(c);
    };
    walk(root);
    const out = [];
    for (const id of ids) {
      try {
        const { model } = await cdp.send("DOM.getBoxModel", { backendNodeId: id });
        out.push({ top: model.border[1], bottom: model.border[5] });
      } catch {}
    }
    return out;
  } finally {
    await cdp.detach().catch(() => {});
  }
};
module.exports = { cueBoxes };
