// What this browser remembers. Safe everywhere: a private window, a full disk
// or damaged JSON reads as "nothing kept", never as an error.
const box = (area) => {
  const get = (key) => { try { return area().getItem(key); } catch { return null; } };
  const drop = (key) => { try { area().removeItem(key); } catch {} };
  // -> true when it was kept
  const set = (key, value) => { try { area().setItem(key, value); return true; } catch { return false; } };
  return {
    get, set, drop,
    json: (key, fallback = null) => { try { const v = JSON.parse(get(key)); return v == null ? fallback : v; } catch { return fallback; } },
    setJson: (key, value) => set(key, JSON.stringify(value)),
  };
};
export const ls = box(() => localStorage); // this browser
export const sess = box(() => sessionStorage); // this tab

// The player's settings on this device (the ones that follow the person are
// laid over them on sign-in: state.js applyPersonPrefs).
export const playerPrefs = {
  all: () => { const v = ls.json("aurora-player"); return v && typeof v === "object" ? v : {}; },
  get: (key, fallback) => { const all = playerPrefs.all(); return key in all ? all[key] : fallback; },
  set: (key, value) => ls.setJson("aurora-player", { ...playerPrefs.all(), [key]: value }),
};

// Who is in on this browser: the profile a reload comes back to, and its
// unlock token — for this tab only, so a new session asks for the password.
export const rememberProfile = (id, token) => {
  ls.set("aurora-profile", id);
  if (token) sess.set(`aurora-token-${id}`, token);
};
export const forgetProfile = (id) => {
  ls.drop("aurora-profile");
  ls.drop("aurora-last"); // (the face a closed server's sign-in opens with)
  if (id) sess.drop(`aurora-token-${id}`);
};
export const savedToken = (id) => sess.get(`aurora-token-${id}`);

// "Keep me signed in on this device" (the server's half: authz.wallSession): what this person
// chose here. Before anybody chose: yes on a phone, and on a computer only they have used.
export const keepHere = (id = "") => {
  const said = ls.json("aurora-keep", {})[id];
  if (typeof said === "boolean") return said;
  const others = ls.json("aurora-recent-profiles", []).filter((x) => x !== id).length;
  return !others || matchMedia("(pointer: coarse) and (max-width: 760px)").matches;
};
export const setKeep = (id, on) => ls.setJson("aurora-keep", { ...ls.json("aurora-keep", {}), [id || ""]: !!on });
