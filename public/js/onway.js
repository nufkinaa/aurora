// One on its way to the server, in words and as a share: the same wherever it
// is seen (its title's page, Downloads, "Something wrong"; the TV says it the
// same way: tv-native/src/downloadsPage.ts).
import { state } from "./state.js";

// never more exact than it is
const about = (secs) => {
  if (secs < 50) return "in a moment";
  const m = Math.max(1, Math.round(secs / 60));
  if (m < 10) return `in about ${m} minute${m === 1 ? "" : "s"}`;
  if (m < 58) return `in about ${Math.round(m / 5) * 5} minutes`;
  const h = Math.round(m / 60);
  return h <= 24 ? `in about ${h === 1 ? "an hour" : `${h} hours`}` : "in a day or more";
};
// When it is there, or what it waits for.
export const whenWords = (j) => {
  if (j.status === "done") return "Almost ready";
  if (j.diskFull) return "Waiting for room on the disk";
  if (j.status === "pending") return `Waiting for ${state.adminName || "the admin"} to say yes`;
  if (j.status === "approved") return j.retryAt ? "No copy yet. Aurora keeps looking." : "Waiting for its turn";
  if (j.replaceWait) return "Ready. It takes over when nobody is watching the old one.";
  if (j.phase === "copying") return "Almost ready";
  if (j.heldBack) return "Waiting a moment for something being watched";
  if (Number.isFinite(j.etaSec)) return `Ready ${about(j.etaSec)}`;
  return j.progress > 0 ? "Getting it" : "Looking for a good copy";
};
// How far, 0..1. Never full before it is there.
export const shareOf = (j) => (j.status !== "downloading" ? 0 : j.phase === "copying" ? 0.98 : Math.min(0.97, j.progress || 0));
