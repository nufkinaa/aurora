// Is there a release this person has not read about? (What's new marks it read.)
import { api } from "./api.js";
import { ls } from "./store.js";

let version = null;
export const isNews = () => !!version && ls.get("aurora-seen-version") !== version;
export const askNews = () => {
  import("./report.js").then((m) => m.sayFixed()).catch(() => {});
  return api.version().then((d) => { version = (d && d.version) || null; dispatchEvent(new Event("aurora-news")); }).catch(() => {});
};
