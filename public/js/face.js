// Your face: the menu behind it on a computer, the same lines as a page
// (#/you) on a phone. One list for both.
import { el, icons, toast, openDialog } from "./ui.js";
import { state, myDownloads } from "./state.js";
import { navigate } from "./router.js";
import { openMenu } from "./menu.js";
import { paintFace } from "./shell.js";
import { showProfileGate } from "./screens/profiles.js";
import { openDoor } from "./door.js";
import { showReportSheet } from "./report.js";
import { isNews } from "./news.js";

export const switchProfile = (pick = null) =>
  showProfileGate(() => {
    openDoor();
    paintFace(state.profile);
    navigate("#/");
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
    state.authMode !== "closed" && !kids && { icon: icons.switch, label: "Switch profile", do: () => switchProfile(), ui: "you.switch" },
    state.user && !kids && { icon: icons.out, label: "Sign out", do: signOut, ui: "you.signout" },
  ];
};

export const openFaceMenu = (anchor, keys) => {
  if (!state.profile) return switchProfile();
  openMenu(anchor, faceLines(), { label: `${state.profile.name}, your menu`, keys });
};

// "Join": a four-letter code from whoever started watching together.
export const joinParty = () => {
  const input = el("input", { class: "in code focusable", type: "text", maxlength: "4", placeholder: "CODE", autocapitalize: "characters", autocomplete: "off", "aria-label": "Code" });
  const go = () => {
    const code = input.value.trim().toUpperCase();
    if (code.length < 4) return toast("A code has four letters");
    d.close();
    navigate(`#/party/${code}`);
  };
  const d = openDialog({
    title: "Watch together", sub: "Type the code from the other screen.", size: "s", body: [input], focus: input,
    actions: [el("button", { type: "button", class: "btn focusable", onclick: () => d.close() }, "Cancel"), el("button", { type: "button", class: "btn btn-primary focusable", onclick: go }, "Join")],
  });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  input.addEventListener("input", () => { input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, ""); });
};
document.addEventListener("aurora-join-party", joinParty);
