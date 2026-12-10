// A title page's actions, for the tests that press them.
//
// On a wide screen only a few are in the page (the primary, Start over, Save
// to this device, My List, Trailer); the rest are lines of the More (•••)
// menu — the same buttons, with the same ids and classes, waiting in a hidden
// holder until the menu opens (public/js/screens/details.js). A phone has
// them all in its strip. These helpers find and press an action wherever it
// is, so a test says what it presses and not where it lives.
const WHERE = ":is(.detail-actions, .detail-more-menu)";

// the action as a locator (it may be out of sight, behind More). The newest
// one: a page being left can still be in the document while it fades.
const action = (page, selector) => page.locator(`${WHERE} ${selector}`).last();

// waits until the page has the action (in view or behind More)
const hasAction = (page, selector, { timeout } = {}) => action(page, selector).waitFor({ state: "attached", timeout });

// opens More (no-op when it is open); resolves with the menu
const openMore = async (page) => {
  const menu = page.locator(".detail-more-menu");
  if (!(await menu.count())) await page.locator(".detail-actions .detail-more").last().click();
  await menu.waitFor();
  // (at rest: it grows in for a fifth of a second)
  await menu.evaluate((m) => Promise.all(m.getAnimations().map((a) => a.finished.catch(() => {}))));
  return menu;
};

// presses the action: at once when it is in view, through More when it is not
const pressAction = async (page, selector) => {
  const a = action(page, selector);
  await a.waitFor({ state: "attached" });
  if (!(await a.isVisible())) await openMore(page);
  await a.click();
};

module.exports = { action, hasAction, openMore, pressAction };
