// Your face: the menu behind it on a computer. A phone and a tablet have a page for it
// (#/you, screens/you.js), whose last lines are these too: one list for both.
import { el, icons } from "./ui.js";
import { avatarOf } from "./avatar.js";
import { api } from "./api.js";
import { state, myDownloads, readyToWatch, recentProfileIds } from "./state.js";
import { navigate } from "./router.js";
import { openMenu } from "./menu.js";
import { paintFace } from "./shell.js";
import { showProfileGate } from "./screens/profiles.js";
import { openDoor, firstStop } from "./door.js";
import { isNews } from "./news.js";

export const switchProfile = (pick = null) =>
  showProfileGate(async () => {
    const stop = await firstStop({ anywhere: true });
    openDoor();
    paintFace(state.profile);
    navigate(stop || "#/");
    dispatchEvent(new HashChangeEvent("hashchange")); // (already on Home: drawn again)
  }, { dismissable: true, pick });

const childMode = () => document.dispatchEvent(new CustomEvent("aurora-child-mode"));
const signOut = () => document.dispatchEvent(new CustomEvent("aurora-sign-out"));

// "2 on the way", "3 ready", or nothing
const downloadsNote = () => {
  const mine = myDownloads().filter((j) => !j.smart);
  const moving = mine.filter((j) => ["pending", "approved", "downloading"].includes(j.status) || (j.status === "done" && !j.libraryId)).length;
  const ready = readyToWatch({ fresh: true }).length;
  return moving ? `${moving} on the way` : ready ? `${ready} ready` : "";
};

// The other people who use this device, the last one first: one press asks for their password.
const others = () => recentProfileIds()
  .map((id) => id !== state.profile?.id && (state.profiles || []).find((p) => p.id === id && !p.locked)).filter(Boolean).slice(0, 3)
  .map((p) => ({
    icon: avatarOf(p, { cls: "avatar small", px: 26 }).outerHTML,
    label: p.name, ui: "you.switch", do: () => switchProfile(p), opens: false,
  }));

export const faceLines = ({ page = false } = {}) => {
  const kids = state.profile?.kids || null;
  const child = { icon: icons.child, label: kids ? "Leave Children mode" : "Children mode", do: childMode, ui: "child.open" };
  const people = state.authMode === "closed" || kids ? [] : [...others(), { icon: icons.switch, label: others().length ? "Someone else" : "Switch profile", do: () => switchProfile(), ui: "you.switch", opens: false }];
  const news = isNews();
  const leave = state.user && !kids && { icon: icons.out, label: "Sign out", do: signOut, ui: "you.signout", opens: false };
  // (on the page Downloads has its place in the dock, the groups of Settings stand above these, and
  // Sign out is the very last, away from what is pressed every day)
  if (page) return [
    { ...child, value: kids ? (kids.maxAge === 0 ? "All ages" : `Up to ${kids.maxAge}`) : "Off" }, ...people, "-",
    { icon: icons.new, label: "What's new", dot: news, to: "#/new", ui: "you.new" },
    { icon: icons.report, label: "Report a problem", do: async () => (await import("./report.js")).showReportSheet(), ui: "you.report" }, "-",
    leave,
  ];
  return [
    !kids && { icon: icons.download, label: "Downloads", note: downloadsNote(), to: "#/downloads", ui: "you.downloads" },
    news && { icon: icons.new, label: "What's new", dot: true, to: "#/new", ui: "you.new" },
    { icon: icons.gear, label: "Settings", to: "#/preferences", ui: "you.settings" },
    "-", child, "-", ...people, leave,
  ];
};

// Aurora has something to say about you (src/lib/remarks picks it): under everything else, so
// nothing moves when it comes.
export const voiceLine = () => {
  const n = el("p", { class: "voice", dir: "auto" });
  api.remark(state.profile.id).then((r) => { if (r && r.text) { n.textContent = r.text; n.classList.add("on"); } }).catch(() => {});
  return n;
};

export const openFaceMenu = (anchor, keys) => {
  if (!state.profile) return switchProfile();
  const m = openMenu(anchor, faceLines(), { label: `${state.profile.name}, your menu`, keys });
  if (m) m.panel.append(voiceLine());
};

// "Join": the four letters of whoever started a film, or a room to choose in.
document.addEventListener("aurora-join-party", () => import("./screens/group.js").then((m) => m.askForCode()));
