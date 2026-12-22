// Your face: the menu behind it on a computer, the same lines as a page
// (#/you) on a phone. One list for both.
import { icons, escapeHtml } from "./ui.js";
import { state, myDownloads, recentProfileIds } from "./state.js";
import { navigate } from "./router.js";
import { openMenu } from "./menu.js";
import { paintFace } from "./shell.js";
import { showProfileGate } from "./screens/profiles.js";
import { openDoor, firstStop } from "./door.js";
import { showReportSheet } from "./report.js";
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
  const ready = mine.filter((j) => j.status === "done" && j.libraryId && !j.seenAt).length;
  return moving ? `${moving} on the way` : ready ? `${ready} ready` : "";
};

// The other people who use this device, the last one first: one press asks for their password.
const others = () => recentProfileIds()
  .map((id) => id !== state.profile?.id && (state.profiles || []).find((p) => p.id === id && !p.locked)).filter(Boolean).slice(0, 4)
  .map((p) => ({
    icon: `<span class="avatar small" ${p.avatarImage ? "" : `style="background:${escapeHtml(p.color || "")}"`}>${p.avatarImage ? `<img src="${escapeHtml(p.avatarImage)}" alt="">` : escapeHtml(p.avatar || "")}</span>`,
    label: p.name, ui: "you.switch", do: () => switchProfile(p),
  }));

export const faceLines = ({ page = false } = {}) => {
  const kids = !!state.profile?.kids;
  const tvs = state.tvs ? state.tvs() : [];
  return [
    !kids && !page && { icon: icons.download, label: "Downloads", note: downloadsNote(), to: "#/downloads", ui: "you.downloads" },
    !kids && tvs.length > 0 && { icon: icons.tv, label: tvs.length === 1 ? tvs[0].name : "Your TVs", note: "Remote", to: "#/remote", ui: "you.remote" },
    !kids && { icon: icons.people, label: "Choose together", to: "#/group", ui: "you.group" },
    isNews() && { icon: icons.new, label: "What's new", dot: true, to: "#/new", ui: "you.new" },
    "-",
    { icon: icons.gear, label: "Settings", to: "#/preferences", ui: "you.settings" },
    { icon: icons.report, label: "Report a problem", do: showReportSheet, ui: "you.report" },
    "-",
    { icon: icons.child, label: kids ? "Leave Children mode" : "Children mode", do: childMode, ui: "child.open" },
    "-",
    ...(state.authMode !== "closed" && !kids ? others() : []),
    state.authMode !== "closed" && !kids && { icon: icons.switch, label: others().length ? "Someone else" : "Switch profile", do: () => switchProfile(), ui: "you.switch" },
    state.user && !kids && { icon: icons.out, label: "Sign out", do: signOut, ui: "you.signout" },
  ];
};

export const openFaceMenu = (anchor, keys) => {
  if (!state.profile) return switchProfile();
  openMenu(anchor, faceLines(), { label: `${state.profile.name}, your menu`, keys });
};

// "Join": the four letters of whoever started a film, or a room to choose in.
document.addEventListener("aurora-join-party", () => import("./screens/group.js").then((m) => m.askForCode()));
