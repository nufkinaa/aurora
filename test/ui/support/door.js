// Getting in the way a person does: the faces, a password, the questions on the door
// (public/js/door.js). `at` is everything of the page that shows.
const at = ".door .door-page:not([hidden])";
const face = (page, name) => page.locator(`${at} .door-face`, { has: page.locator(`.door-name:text-is("${name}")`) });
// One question: type the answer and go on
const answer = async (page, name, text) => {
  const field = page.locator(`${at} input.in[name="${name}"]`);
  await field.fill(text);
  await field.press("Enter");
};
const title = (page, text) => page.locator(`${at} h1`, { hasText: text }).waitFor();
const press = (page, text) => page.locator(`.door :is(button, a)`, { hasText: text }).locator("visible=true").first().click();
// what the line under the field says
const says = (page, re) => page.waitForFunction(([sel, src]) => {
  const n = document.querySelector(`${sel} .ask-note`);
  return n && new RegExp(src).test(n.textContent);
}, [at, re.source]);
// Whose the app is (null: nobody is in)
const who = (page) => page.evaluate(() => import("/js/state.js").then((m) => (m.state.profile || {}).name || null));
// The door is gone, and the app is theirs
const inside = async (page, name) => {
  await page.waitForSelector("html:not(.door)", { state: "attached" });
  await page.waitForSelector(".door", { state: "detached" });
  await page.waitForSelector("#app .screen, #app .player");
  await page.waitForFunction((n) => import("/js/state.js").then((m) => (m.state.profile || {}).name === n), name);
};
module.exports = { at, face, answer, title, press, says, who, inside };
