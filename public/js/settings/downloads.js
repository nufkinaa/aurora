// Settings, Downloads: how big a download is, when it may use the line, and what is said and
// done by itself.
import { toast, haptic } from "../ui.js";
import { state } from "../state.js";
import { ls } from "../store.js";
import * as offline from "../offline.js";
import * as push from "../push.js";
import { SIZES } from "../offlinePicker.js";
import { goLine, switchLine, choiceLine, part, prefNow, savePref } from "./lines.js";

// One question, two places it is answered: said in the app on every device (the profile), and as
// this device's own notification, for which it asks the browser the first time.
const canNotify = () => push.supported() || "Notification" in window;
const setNotify = async (on) => {
  await savePref({ readyNotice: on });
  if (!on) {
    ls.set("aurora-notify-ready", "0");
    push.disable();
    return;
  }
  if (!canNotify()) return; // (in Aurora itself it is said all the same)
  try {
    if (push.supported()) await push.enable();
    else if (Notification.permission !== "granted" && (await Notification.requestPermission()) !== "granted") return;
    ls.set("aurora-notify-ready", "1");
  } catch { toast("Aurora will say so in the app. This browser doesn't let it send notifications."); }
};

export const downloads = () => {
  const here = offline.available();
  return [
    part(null,
      switchLine({
        label: "Tell me when something is ready", note: push.needsInstall() ? "Add Aurora to your Home Screen to hear it while Aurora is closed." : "Only what you asked for.",
        on: prefNow("readyNotice", true) !== false, set: setNotify, ui: "settings.notify",
      })),
    part("On this device",
      here && choiceLine({
        label: "Size of a download", options: SIZES.map((s) => [s.quality, s.label, s.sub]), other: "Asked once", ui: "settings.dlsize",
        value: () => (offline.preferredQuality() === "1080" ? "original" : offline.preferredQuality()), set: (v) => offline.setPreferredQuality(v),
      }),
      here && offline.wifiOnly.known() && switchLine({ label: "Only on Wi-Fi", note: "Downloads wait while you are on mobile data.", on: offline.wifiOnly.get(), ui: "settings.wifi", set: (on) => { haptic(8); offline.wifiOnly.set(on); } }),
      here && switchLine({ label: "Keep the next episode with me", note: "Finish a downloaded episode, and the next one downloads.", on: offline.smartNext.get(), ui: "settings.keepnext", set: (on) => offline.smartNext.set(on) }),
      here ? goLine({ label: "What's on this device", to: "#/downloads", ui: "settings.link" })
        : goLine({ label: "Downloads don't work at this address", note: `They need Aurora's secure address (https). This one is ${location.host}.`, chevron: false, do: () => {} })),
    !state.profile.kids && part("What Aurora fetches",
      switchLine({ label: "Tidy up after me", note: "Episodes Aurora fetched by itself go once you've watched them. What you asked for stays.", on: prefNow("smartCleanup", true) !== false, ui: "settings.tidy", set: (on) => savePref({ smartCleanup: on }) })),
  ];
};
