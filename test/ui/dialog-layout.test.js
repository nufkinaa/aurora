// One dialog layout for the whole website (ui-dialogs, 2026-12-11): every
// dialog is a .modal card in a .modal-backdrop, built by ui.js openDialog —
// a head (title, optional one-line note, a 40 px X), a body that is the ONLY
// part that scrolls, and a foot that stays in view with Cancel then the one
// primary on the right (computer), or stacked full width with the primary on
// top (phone, a bottom sheet). This walks the dialogs and checks each one at
// 1440×900 and 390×844:
//   · the foot is on screen without scrolling, and the card is no taller
//     than min(86dvh, 720px) (computer) / 88dvh (phone);
//   · the buttons: right-aligned on one row, Cancel before the primary,
//     40 px tall (computer) — full width, 48 px, the primary on top (phone);
//   · a 40 px X at the top right;
//   · the body is the scroller (and does scroll when the content is long);
//   · Esc closes it, also from inside a text field.
const assert = require("node:assert/strict");
const { suite, DESKTOP, PHONE } = require("./helpers");
const { pressAction } = require("./title-actions");

const ui = suite({
  // a profile with a password, for the wall's Unlock
  setup: async (srv) => { srv.profiles.locked = await srv.api.createProfile("Locked"); },
});

// Open one dialog. Each returns once a .modal is on the page.
const OPEN = {
  confirm: (page) => page.evaluate(async () => { (await import("/js/ui.js")).confirmSheet({ title: "Remove it?", text: "It goes from this list. You can add it again.", ok: "Remove", cancel: "Keep it" }); }),
  prompt: (page) => page.evaluate(async () => { (await import("/js/ui.js")).promptSheet({ title: "This device's name", text: "Your phone lists this device under this name.", value: "Kitchen laptop", ok: "Save" }); }),
  report: (page) => page.evaluate(() => document.dispatchEvent(new Event("aurora-report"))),
  party: (page) => page.evaluate(() => document.dispatchEvent(new Event("aurora-join-party"))),
  children: (page) => page.evaluate(() => document.dispatchEvent(new Event("aurora-child-mode"))),
  claim: (page) => page.evaluate(async () => { (await import("/js/claim.js")).showClaimModal({ suggestedUsername: "tester", hasPassword: false, name: "Tester" }, () => {}, {}); }),
  profile: (page) => page.evaluate(async () => { const { state } = await import("/js/state.js"); (await import("/js/screens/profiles.js")).profileModal(state.profile, () => {}); }),
  pin: (page) => page.evaluate(async () => { (await import("/js/screens/profiles.js")).pinPrompt({ title: "Household PIN", note: "The PIN opens a profile with no password.", action: async () => {} }); }),
  // many sizes and sounds: a long body
  offlineSize: (page) => page.evaluate(async () => {
    try { localStorage.removeItem("aurora-offline-quality"); } catch {}
    const opts = Array.from({ length: 9 }, (_, i) => ({ quality: ["original", "1080", "720", "480", "a", "b", "c", "d", "e"][i], label: `Size ${i + 1}`, detail: "H.264 · stereo — plays on anything", note: "Converted on the server first; that takes a while for a long film.", sizeBytes: (9 - i) * 2e8, estimated: true }));
    opts.audio = [{ lang: "en", label: "English" }, { lang: "he", label: "Hebrew" }];
    opts.chosenAudio = 0;
    (await import("/js/offlinePicker.js")).pickOfflineQuality(opts, { title: "Test Film" });
  }),
  long: (page) => page.evaluate(async () => {
    const { openDialog, el } = await import("/js/ui.js");
    const d = openDialog({
      title: "A long one", sub: "Its body scrolls, its foot stays.", size: "m", cls: "test-long",
      body: Array.from({ length: 40 }, (_, i) => el("p", { class: "modal-text" }, `Line ${i + 1} of a long dialog.`)),
      actions: [el("button", { type: "button", class: "btn focusable", onclick: () => d.close() }, "Cancel"), el("button", { type: "button", class: "btn btn-primary focusable", onclick: () => d.close() }, "Go")],
    });
  }),
};

// What a dialog looks like right now (the newest one), once it has settled
// (the card rises in; a step fills in).
const measure = async (page) => {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect && a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
  return measureNow(page);
};
const measureNow = (page) => page.evaluate(() => {
  const wraps = [...document.querySelectorAll(".modal-backdrop:not(.leaving)")];
  const wrap = wraps[wraps.length - 1];
  const card = wrap.querySelector(".modal");
  const r = (n) => { const b = n.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height }; };
  const body = card.querySelector(".modal-body");
  const foot = card.querySelector(".modal-foot");
  const x = card.querySelector(".modal-head > .modal-x");
  const cs = getComputedStyle(card);
  const btns = foot && !foot.hidden ? [...foot.querySelectorAll(":scope > .btn")].filter((b) => b.offsetParent) : [];
  return {
    vw: innerWidth, vh: innerHeight,
    card: r(card), radius: cs.borderTopLeftRadius, maxH: cs.maxHeight, cardOverflow: cs.overflowY,
    body: { ...r(body), overflow: getComputedStyle(body).overflowY, scrolls: body.scrollHeight > body.clientHeight + 1 },
    foot: foot && !foot.hidden ? r(foot) : null,
    x: x ? r(x) : null,
    btns: btns.map((b) => ({ ...r(b), primary: b.classList.contains("btn-primary"), danger: b.classList.contains("danger"), text: b.textContent.trim() })),
    focus: document.activeElement && card.contains(document.activeElement) ? (document.activeElement.textContent || document.activeElement.tagName).trim().slice(0, 40) : null,
    focusTag: document.activeElement ? document.activeElement.tagName : null,
  };
});

const near = (a, b, d = 2) => Math.abs(a - b) <= d;
// DIALOG_SHOTS=<folder>: a picture of each dialog as it is measured
const shot = async (page, name) => {
  if (!process.env.DIALOG_SHOTS) return;
  require("fs").mkdirSync(process.env.DIALOG_SHOTS, { recursive: true });
  await page.screenshot({ path: require("path").join(process.env.DIALOG_SHOTS, `${name}.jpg`), type: "jpeg", quality: 80 }).catch(() => {});
};

const checkLayout = (m, { phone, name }) => {
  const at = `${name} (${phone ? "phone" : "computer"})`;
  // the X: 40 px, top right
  assert.ok(m.x, `${at}: a close X`);
  assert.ok(near(m.x.w, 40) && near(m.x.h, 40), `${at}: the X is 40 px (${m.x.w}×${m.x.h})`);
  assert.ok(m.card.r - m.x.r < 30 && m.x.t - m.card.t < 40, `${at}: the X is at the top right`);
  // the body scrolls, the card does not
  assert.equal(m.body.overflow, "auto", `${at}: the body is the scroller`);
  assert.equal(m.cardOverflow, "hidden", `${at}: the card itself does not scroll`);
  // the foot is on screen
  if (m.foot) {
    assert.ok(m.foot.t >= 0 && m.foot.b <= m.vh + 0.5, `${at}: the foot is on screen without scrolling (${Math.round(m.foot.t)}–${Math.round(m.foot.b)} of ${m.vh})`);
    assert.ok(m.body.b <= m.foot.t + 1, `${at}: the body ends above the foot`);
  }
  if (phone) {
    assert.ok(m.card.h <= m.vh * 0.88 + 1, `${at}: no taller than 88dvh (${m.card.h})`);
    assert.ok(near(m.card.b, m.vh, 1) && near(m.card.w, m.vw, 1), `${at}: a bottom sheet the width of the screen`);
    assert.equal(m.radius, "28px", `${at}: top corners 28`);
    for (const b of m.btns) {
      assert.ok(near(b.h, 48, 2), `${at}: “${b.text}” is 48 px (${b.h})`);
      assert.ok(near(b.w, m.foot.w, 1), `${at}: “${b.text}” is the foot's width`);
    }
    const prim = m.btns.find((b) => b.primary);
    if (prim) assert.ok(m.btns.every((b) => b === prim || b.t > prim.t), `${at}: the primary is on top of the stack`);
  } else {
    assert.ok(m.card.h <= Math.min(m.vh * 0.86, 720) + 1, `${at}: no taller than min(86dvh, 720px) (${m.card.h})`);
    assert.ok([400, 560, 720].some((w) => near(m.card.w, w, 1)), `${at}: 400, 560 or 720 wide (${m.card.w})`);
    assert.ok(near((m.card.l + m.card.r) / 2, m.vw / 2, 1), `${at}: centred`);
    if (m.btns.length) {
      const row = m.btns.filter((b) => near(b.t, m.btns[m.btns.length - 1].t, 2));
      assert.equal(row.length, m.btns.length, `${at}: the buttons are on one row`);
      for (const b of m.btns) assert.ok(near(b.h, 40, 2), `${at}: “${b.text}” is 40 px (${b.h})`);
      assert.ok(near(m.btns[m.btns.length - 1].r, m.foot.r, 1), `${at}: the buttons end at the right edge`);
      for (let i = 1; i < m.btns.length; i++) assert.ok(m.btns[i].l > m.btns[i - 1].l, `${at}: the buttons read left to right in their order`);
      const prim = m.btns.findIndex((b) => b.primary);
      if (prim >= 0) assert.equal(prim, m.btns.length - 1, `${at}: the primary is on the far right`);
    }
  }
};

const escCloses = async (page, at) => {
  const n = await page.locator(".modal-backdrop:not(.leaving)").count();
  await page.keyboard.press("Escape");
  await page.waitForFunction((n) => document.querySelectorAll(".modal-backdrop:not(.leaving)").length === n - 1, n, { timeout: 4000 })
    .catch(() => { throw new Error(`${at}: Esc did not close it`); });
  await page.waitForFunction(() => !document.querySelector(".modal-backdrop"), null, { timeout: 4000 });
};

for (const [vpName, viewport] of [["computer", DESKTOP], ["phone", PHONE]]) {
  const phone = vpName === "phone";
  ui.test(`${vpName}: every dialog has the one layout — foot in view, buttons in order, an X, the body scrolls, Esc closes`, { viewport: phone ? PHONE : { width: 1440, height: 900 } }, async ({ page, goto, signIn, freshProfile }) => {
    await freshProfile(); // somebody to recommend to
    await signIn(await freshProfile());
    await goto("#/");
    const names = Object.keys(OPEN);
    for (const name of names) {
      await OPEN[name](page);
      await page.waitForSelector(".modal-backdrop:not(.leaving) .modal");
      // (settled: the card rises in, a step fills in)
      await page.waitForTimeout(450);
      const m = await measure(page);
      await shot(page, `${vpName}-${name}`);
      checkLayout(m, { phone, name });
      if (name === "long" || name === "offlineSize" || (phone && name === "profile")) assert.ok(m.body.scrolls, `${name}: a long body scrolls inside the dialog`);
      if (name === "prompt") assert.equal(m.focusTag, "INPUT", "prompt: the field has the focus (Esc is pressed from inside it)");
      await escCloses(page, `${name} (${vpName})`);
    }
    if (!phone) {
      // the keyboard shortcuts ("?"), a computer's
      await page.keyboard.press("Shift+Slash");
      await page.waitForSelector(".modal.shortcuts-dialog");
      await page.waitForTimeout(450);
      checkLayout(await measure(page), { phone, name: "shortcuts" });
      await escCloses(page, "shortcuts");
    }
  });
}

ui.test("computer: a destructive question — the red button on the right, Cancel has the focus (never the Enter default); the X, Esc and a press outside each answer no", { viewport: { width: 1440, height: 900 } }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/");
  const ask = () => page.evaluate(async () => {
    window.__answer = "pending";
    const { confirmSheet } = await import("/js/ui.js");
    confirmSheet({ title: "Delete “Test”?", text: "There is no undo.", ok: "Delete profile", cancel: "Keep it", danger: true }).then((v) => { window.__answer = v; });
  });
  const answer = () => page.waitForFunction(() => window.__answer !== "pending").then(() => page.evaluate(() => window.__answer));
  await ask();
  await page.waitForSelector(".modal.confirm-sheet");
  await page.waitForTimeout(300);
  const m = await measure(page);
  checkLayout(m, { phone: false, name: "delete" });
  assert.deepEqual(m.btns.map((b) => [b.text, b.danger, b.primary]), [["Keep it", false, false], ["Delete profile", true, false]]);
  assert.equal(m.focus, "Keep it", "Cancel has the focus");
  await page.keyboard.press("Enter");
  assert.equal(await answer(), false, "Enter keeps it");
  await page.waitForSelector(".modal-backdrop", { state: "detached" });
  // the X
  await ask();
  await page.locator(".modal.confirm-sheet .modal-x").click();
  assert.equal(await answer(), false, "the X says no");
  await page.waitForSelector(".modal-backdrop", { state: "detached" });
  // a press outside
  await ask();
  await page.waitForSelector(".modal.confirm-sheet");
  await page.mouse.click(30, 450);
  assert.equal(await answer(), false, "a press outside says no");
  await page.waitForSelector(".modal-backdrop", { state: "detached" });
  // and the red button does delete
  await ask();
  await page.locator(".modal.confirm-sheet .btn.danger").click();
  assert.equal(await answer(), true);
});

ui.test("computer: a question over a dialog — Esc closes only the question; focus goes back where it was", { viewport: { width: 1440, height: 900 } }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/");
  await OPEN.report(page);
  await page.waitForSelector(".modal.report");
  await page.locator(".report-doing").focus();
  await page.evaluate(async () => { (await import("/js/ui.js")).confirmSheet({ title: "Remove it?", text: "A question.", ok: "Remove", cancel: "Keep it" }); });
  await page.waitForSelector(".modal.confirm-sheet");
  await page.waitForTimeout(200);
  await page.keyboard.press("Escape");
  await page.waitForSelector(".modal.confirm-sheet", { state: "detached" });
  assert.equal(await page.locator(".modal.report").count(), 1, "the report is still open");
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains("report-doing")), true, "the focus is back in the report's field");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".modal.report", { state: "detached" });
});

ui.test("computer: one disabled look — a primary that cannot be pressed yet is the white key at 40 %", { viewport: { width: 1440, height: 900 } }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/");
  await OPEN.children(page);
  await page.waitForSelector('.modal.child-sheet [data-ui="child.on"]');
  const s = await page.evaluate(() => {
    const b = document.querySelector('.modal.child-sheet [data-ui="child.on"]');
    const c = getComputedStyle(b);
    return { disabled: b.disabled, opacity: c.opacity, bg: `${c.backgroundImage} ${c.backgroundColor}` };
  });
  assert.equal(s.disabled, true);
  // (an unlit key: the glass with quiet words; white at 40 % read as a grey block)
  assert.equal(s.opacity, "1");
  assert.doesNotMatch(s.bg, /rgb\(255, 255, 255\)/, `a key that cannot be pressed is still lit (${s.bg})`);
  await page.keyboard.press("Escape");
});

for (const [vpName, viewport] of [["computer", { width: 1440, height: 900 }], ["phone", PHONE]]) {
  const phone = vpName === "phone";
  ui.test(`${vpName}: the wall's Unlock wears the same layout (Cancel, then Unlock; the field has the focus)`, { viewport }, async ({ page, goto }) => {
    // Unlock, at the wall: the password field has the focus, Esc closes from inside it
    await goto("#/", { wait: false });
    await page.click('.profiles-gate .profile-tile[title="Locked"]');
    await page.waitForSelector(".modal.unlock-dialog");
    await page.waitForTimeout(200);
    const m = await measure(page);
    checkLayout(m, { phone, name: "unlock" });
    assert.deepEqual(m.btns.map((b) => b.text), ["Cancel", "Unlock"]);
    assert.equal(m.focusTag, "INPUT", "the password field has the focus");
    await escCloses(page, `unlock (${vpName})`);
    assert.equal(await page.locator(".profiles-gate").count(), 1, "Esc closed the dialog, not the wall");
  });
  ui.test(`${vpName}: a title's Recommend wears the same layout (Cancel, then Send; Send waits at 40 %)`, { viewport }, async ({ page, goto, signIn, freshProfile, lib }) => {
    let m;
    // Recommend, on a film's page
    await freshProfile(); // somebody to recommend to
    await signIn(await freshProfile());
    await goto(`#/movie/${lib.film1.id}`);
    await pressAction(page, '[data-ui="detail.recommend"]'); // (behind More on a wide screen)
    await page.waitForSelector(".rec-sheet .rec-person");
    m = await measure(page);
    await shot(page, `${vpName}-recommend`);
    checkLayout(m, { phone, name: "recommend" });
    assert.deepEqual(m.btns.map((b) => b.text), ["Cancel", "Send"]);
    const send = await page.evaluate(() => { const b = document.querySelector('.rec-sheet [data-ui="recommend.send"]'); const c = getComputedStyle(b); return { disabled: b.disabled, lit: /rgb\(255, 255, 255\)/.test(`${c.backgroundImage} ${c.backgroundColor}`) }; });
    assert.deepEqual(send, { disabled: true, lit: false }, "nobody picked: Send is an unlit key");
    await escCloses(page, `recommend (${vpName})`);
  });
}

ui.run({ concurrency: 1 });
