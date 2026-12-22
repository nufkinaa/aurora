// The old sheet of name, face and password, for the Settings page that still opens it.
// (n-settings replaces that page: this file goes with it.)
import { el, toast, confirmSheet, openDialog } from "../ui.js";
import { api } from "../api.js";
import { state, setProfile } from "../state.js";
import { forgetProfile } from "../store.js";

const AVATARS = [
  "🍿", "🎬", "🦊", "🐼", "🚀", "🌵", "🦖", "👾", "🐳", "🌙", "⚡", "🔥",
  // the expanded set (prompt 8): more personalities to pick from
  "🐱", "🐶", "🦉", "🐸", "🦄", "🐧", "🍕", "🍩", "☕", "🌈", "🎧", "🎮",
  "🏀", "⚽", "🌊", "🍁", "🎃", "❄️", "💜", "🛸", "🧠", "🕶️", "👑", "🧸",
];
const COLORS = ["#e05f2c", "#8b7bff", "#2c9fe0", "#38b26c", "#d94f8a", "#e0b52c", "#7a5cd6", "#4ec3c9"];

// Shortest password accepted when creating a profile (mirrored server-side in
// routes/profiles.js — keep the two in step).
const MIN_PW = 4;
// The site's one dialog layout (ui.js openDialog): `build(close)` returns
// its { title, sub, body, actions, size, focus } — Back, Esc, the X and a
// press outside close it, with the focus scope and focus return.
const modal = (build, onClose = null) => {
  let d = null;
  const close = () => d && d.close();
  const spec = build(close);
  d = openDialog({ ...spec, onClose: () => { if (onClose) onClose(); } });
  return { close, box: d.card };
};

export const kidsLabel = (kids) =>
  !kids ? "" : kids.maxAge === 0 ? "all-ages titles only" : `titles up to ${kids.maxAge}+`;

// Create (existing=null) or edit an existing profile, including its password.
export const profileModal = (existing, onDone) => {
  let avatar = existing?.avatar || AVATARS[Math.floor(Math.random() * AVATARS.length)];
  let color = existing?.color || COLORS[Math.floor(Math.random() * COLORS.length)];

  const nameInput = el("input", { type: "text", class: "focusable", value: existing?.name || "", placeholder: "Name", maxlength: "24", dir: "auto" });
  // A kids profile's sheet has no password, email or delete (the server
  // refuses those from inside a kids profile; the admin's People tab has them).
  const wasKids = existing && existing.kids ? existing.kids : null;

  // Email — EDIT mode only (creation goes through the request-access flow).
  // Prefilled only for the signed-in profile: emails never ride the public
  // wall data, so another profile's email simply starts blank here.
  const ownEmail = existing && state.user && state.user.profileId === existing.id ? state.user.email || "" : "";
  const emailInput = existing && !wasKids
    ? el("input", {
        type: "email", class: "focusable", value: ownEmail,
        placeholder: "Email (optional)", maxlength: "80", autocomplete: "email",
        "data-initial": ownEmail,
      })
    : null;

  // Approval fields — only when REQUESTING a new profile. Editing an existing
  // one is unchanged: these never appear and are never sent.
  const realNameInput = el("input", {
    type: "text", class: "focusable", placeholder: "e.g. Dana Cohen", maxlength: "60", autocomplete: "name", dir: "auto",
  });
  const noteInput = el("input", {
    type: "text", class: "focusable", placeholder: "Optional — a bribe, an explanation, or a fun fact", maxlength: "200", dir: "auto",
  });

  const avatarPick = el("div", { class: "avatar-pick" },
    AVATARS.map((a) => el("button", {
      class: `focusable ${a === avatar ? "on" : ""}`,
      onclick: (e) => { avatar = a; avatarPick.querySelectorAll("button").forEach((b) => b.classList.remove("on")); e.currentTarget.classList.add("on"); },
    }, a)));
  const colorPick = el("div", { class: "color-pick" },
    COLORS.map((c) => el("button", {
      class: `focusable ${c === color ? "on" : ""}`, style: { background: c }, "aria-label": c,
      onclick: (e) => { color = c; colorPick.querySelectorAll("button").forEach((b) => b.classList.remove("on")); e.currentTarget.classList.add("on"); },
    })));

  // Password fields. New profile: password + confirm, both REQUIRED (a profile
  // is private by default; see MIN_PW). Existing: current (only if it already
  // has a password) + new (blank = leave/keep, or set).
  const isNew = !existing;
  const hasPw = !!existing?.hasPassword;
  const curPw = el("input", { type: "password", class: "focusable", placeholder: "Current password", autocomplete: "off" });
  const newPw = el("input", {
    type: "password", class: "focusable", autocomplete: "new-password",
    placeholder: hasPw ? "New password (optional)" : isNew ? `Password (at least ${MIN_PW} characters)` : "Password (optional)",
  });
  // Confirm only on creation: a mistyped password can't be removed without
  // knowing it, so a typo here would need an admin to delete the profile.
  const confirmPw = el("input", { type: "password", class: "focusable", placeholder: "Repeat password", autocomplete: "new-password" });
  const pwErr = el("div", { class: "pw-error hidden" });
  // (auth-round) "Forgot your current password?": a session the server trusts
  // (this browser, signed in by the person within 30 days — never a TV) may set
  // a new one without it; every other device is signed out then.
  let forgotMode = false;
  const forgotNote = el("p", { class: "field-hint", hidden: true },
    "You're signed in on this device, so you can set a new password without the old one. Your other devices will be signed out.");
  const forgotLink = el("button", {
    type: "button", class: "pw-forgot focusable", hidden: true, "data-ui": "profile.forgotcurrent",
    onclick: () => {
      forgotMode = true;
      curPw.hidden = true;
      forgotLink.hidden = true;
      forgotNote.hidden = false;
      newPw.focus();
    },
  }, "Forgot your current password?");
  if (hasPw && existing && state.user && state.user.profileId === existing.id) {
    api.passwordOptions().then((o) => { if (o && !o.needsCurrent) forgotLink.hidden = false; }).catch(() => {});
  }

  const pwSection = wasKids ? null : el("div", {},
    el("label", {}, isNew || hasPw ? "Password" : "Password (optional)"),
    hasPw ? curPw : "",
    hasPw ? forgotLink : "",
    hasPw ? forgotNote : "",
    newPw,
    isNew ? confirmPw : "",
    isNew ? el("div", { class: "field-hint" }, "Every profile gets a password — so nobody else can blame you for your watch history.") : "",
    hasPw ? el("button", {
      class: "btn small focusable", style: { marginTop: "8px", color: "#ff7a7a" },
      onclick: async () => {
        pwErr.classList.add("hidden");
        try {
          await api.setPassword(existing.id, "", curPw.value);
          toast("Password removed — living dangerously", "🔓");
          onDoneClose();
        } catch { showPwErr("That's not the current password."); }
      },
    }, "Remove password") : ""
  );

  const showPwErr = (m) => { pwErr.textContent = m; pwErr.classList.remove("hidden"); };
  let onDoneClose = () => {};

  // Inside children mode this sheet only says so in one line; the switch is js/childmode.js.
  const kidsSection = wasKids
    ? el("div", { class: "field kids-field" },
        el("div", { class: "kids-row" },
          el("span", {}, el("span", { class: "kids-badge" }, "Kids"), ` Children mode · ${kidsLabel(wasKids)}`)))
    : null;

  modal((close) => {
    onDoneClose = () => { close(); onDone(); };
    const save = async () => {
      const name = nameInput.value.trim();
      if (!name) return nameInput.focus();
      pwErr.classList.add("hidden");
      try {
        if (existing) {
          await api.updateProfile(existing.id, { name, avatar, color });
          // Email (a sign-in identifier) lives here with the rest of the
          // profile's identity. Only sent when it actually changed.
          if (emailInput && emailInput.value.trim() !== (emailInput.dataset.initial || "")) {
            try {
              const r = await api.setProfileEmail(existing.id, emailInput.value.trim());
              if (state.user && state.user.profileId === existing.id) state.user = r.user;
            } catch (e) {
              return showPwErr(e.message || "Couldn't save that email.");
            }
          }
          if (newPw.value && !wasKids && forgotMode) {
            // no current password: the signed-in device's own change (all other devices signed out)
            const r = await api.changePassword(newPw.value, undefined, true);
            if (state.profile?.id === existing.id && r && r.token) await setProfile(state.profile, r.token);
            toast(`New password saved${r && r.signedOutOthers ? ". Your other devices were signed out" : ""}`, "🔒");
          } else if (newPw.value && !wasKids) {
            await api.setPassword(existing.id, newPw.value, hasPw ? curPw.value : "");
            // Changing the password invalidates old tokens — re-unlock and
            // persist the fresh one (via setProfile) so this session, AND the
            // next reload, stay signed in.
            if (state.profile?.id === existing.id) {
              try {
                const { token } = await api.unlockProfile(existing.id, newPw.value);
                await setProfile(state.profile, token);
              } catch {
                toast("Password changed — please switch back into this profile", "⚠️");
              }
            }
            toast("New password locked in", "🔒");
          }
        } else {
          // Mandatory password on creation, validated before the round-trip so
          // we never create a profile that then fails to get its password.
          if (newPw.value.length < MIN_PW) {
            return showPwErr(`${MIN_PW} characters. Four. We lowered the bar to the floor and you still tripped.`);
          }
          if (newPw.value !== confirmPw.value) {
            return showPwErr("Those two don't match. Happens to the best of us.");
          }
          const realName = realNameInput.value.trim();
          if (realName.length < 2) {
            return showPwErr(`Add your real name — ${state.adminName} can't approve a mystery.`);
          }
          // Files a REQUEST — the server hashes the password now, so the profile
          // is protected the moment it's approved and never exists unprotected.
          await api.createProfile({
            name, avatar, color, password: newPw.value, realName, note: noteInput.value.trim(),
          });
          // Don't drop them back into a picker that won't show the profile yet.
          close();
          onDone();
          return;
        }
        onDoneClose();
      } catch (e) {
        // The server's own message when it sent one (a duplicate name, a full queue, an expired
        // token): each needs a different answer.
        showPwErr(
          (e && e.message) ||
            (existing ? "Couldn't save that profile." : "Couldn't send that request — is the server awake?")
        );
      }
    };
    return {
      title: existing ? "Edit profile" : "New profile",
      sub: isNew ? `Every new profile needs ${state.adminName}'s approval. Yes, even yours. Especially yours.` : null,
      size: "m", cls: "profile-dialog", focus: nameInput,
      body: [
      el("div", { class: "field" }, el("label", {}, "Name"), nameInput),
      emailInput && el("div", { class: "field" },
        el("label", {}, "Email"),
        emailInput,
        el("div", { class: "field-hint" }, "Optional — sign in with it instead of your username. Blank removes it.")),
      isNew && el("div", { class: "field" },
        el("label", {}, "Your real name"),
        realNameInput,
        el("div", { class: "field-hint" }, "Your actual name. Not your gamertag. Whoever runs this server has to know who they're letting in.")
      ),
      isNew && el("div", { class: "field" }, el("label", {}, "Note"), noteInput),
      el("div", { class: "field" }, el("label", {}, "Avatar"), avatarPick),
      el("div", { class: "field" }, el("label", {}, "Color"), colorPick),
      kidsSection,
      el("div", { class: "field" }, pwSection, pwErr),
      ],
      // Delete (when there is one) on the far left, away from Save
      actions: [
        existing && !wasKids && state.profiles.length > 1 &&
          el("button", {
            type: "button", class: "btn danger focusable profile-delete",
            onclick: async () => {
              // One tap used to delete a profile — watch history, list,
              // ratings, gone, no question asked.
              const sure = await confirmSheet({
                title: `Delete “${existing.name}”?`,
                text: "Its watch history, My List and ratings go with it. There is no undo.",
                ok: "Delete profile",
                cancel: "Keep it",
                icon: "🗑",
                danger: true,
              });
              if (!sure) return;
              try {
                await api.deleteProfile(existing.id);
                // Deleting the profile you're currently using would leave the
                // app with no active profile — reset to the picker cleanly.
                if (state.profile?.id === existing.id) {
                  forgetProfile(existing.id);
                  location.reload();
                  return;
                }
                onDoneClose();
              } catch { showPwErr("Couldn't delete that one — locked, maybe?"); }
            },
          }, "Delete profile"),
        el("button", { type: "button", class: "btn focusable", onclick: close }, "Cancel"),
        el("button", { type: "button", "data-ui": "profile.save", class: "btn btn-primary focusable", onclick: save }, existing ? "Save" : "Create"),
      ],
    };
  });
};
