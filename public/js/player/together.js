// Watching together: play, pause and jumps are shared, everyone waits for whoever is still
// loading, and the panel with the invitation.
import { el, icons, fmtClock } from "../ui.js";
import { avatarOf } from "../avatar.js";
import { state } from "../state.js";
import { party, createParty, askMore, joinParty, leaveParty, sendPartyState, onPartyState, onPartyUpdate, onPartyEnded, onPartyItem, onPartyReact, serverNow, sayAside, backInParty, sendPartyBuffering, sendPartyReaction, partyInviteUrl, myPartyName, REACTIONS } from "../party.js";
import { SYNC, targetOf, startsIn, decide, landTolerance, aheadOf, readyToGo, waitingWords } from "../partySync.js";
import { track } from "../usage.js";
import { askTogether, names } from "../recommend.js";
import { button } from "./stage.js";
import { heading } from "./panels.js";

export const addTogether = (player) => {
  const { goPlay, item, isTorrent, video, overlay, effTime, seekTo } = player;
  // At the top while it runs: how many are here, and the way to the panel. Under the title:
  // who everyone is waiting for.
  const partyBtn = button("Watching together", icons.people, "player.party", () => player.togglePanel("together"), "player-party hidden");
  const partyCount = el("span", { class: "party-count" });
  partyBtn.append(partyCount);
  player.topBar.querySelector(".player-title").after(partyBtn);
  const waitLine = el("div", { class: "party-wait", role: "status" });
  const reactLayer = el("div", { class: "party-reactions", "aria-hidden": "true" });
  const tapJoin = el("button", { type: "button", "data-ui": "player.party.tapjoin", class: "btn btn-primary party-join focusable hidden", onclick: () => player.tapJoinPress() }, "Join in");
  overlay.append(waitLine, reactLayer, tapJoin);

  // Shared remote: our play / pause / seek goes to the others; theirs lands
  // here (`party: true`: it goes nowhere from here). `partyEcho`: until when what the player does
  // by itself may only be the echo of that.
  const partyCode = (location.hash.match(/[?&]party=([A-Za-z0-9]{4,6})/) || [])[1] || null;
  player.partyEcho = 0;
  player.partySync = null;
  // (the browser refused to start it by itself: stream.js)
  player.askToJoin = () => tapJoin.classList.remove("hidden");
  // Set when this player hands over to the next episode's player with the
  // party still running (host moved on, or guest following) — the route
  // cleanup then leaves the party alone instead of ending it.
  player.keepParty = false;
  const inParty = player.inParty = () => !!party.current;
  const partySnapshotOf = player.partySnapshotOf = (it) =>
    it._isTorrent || isTorrent && it.id === item.id
      ? { ...(player.streamMeta() || {}), cover: it.cover, backdrop: it.backdrop }
      : { id: it.id, title: it.title, showTitle: it.showTitle || item.showTitle, season: it.season, episode: it.episode, cover: it.cover || item.cover };
  // What the PERSON did goes to the party: play/pause from a button, the remote or a media key,
  // and committed seeks. Not the raw video events, which the player's own restarts fire all the
  // time. The echo mute does not apply: a press right after someone else's is still a press.
  player.partyUser = (playing) => {
    player.partyStands = false;
    if (!inParty()) return;
    sendPartyState(playing, effTime(), playing ? "play" : "pause");
  };
  // Staying in step (rules in partySync.js). The party's state is a line: (playing, position,
  // at), `at` in SERVER time. A member lands on it when joining and follows each action;
  // between actions nobody is moved and the film's speed is never touched, except a member far
  // off. A member whose film stalls says so, the party waits for it, then everyone starts
  // together.
  const heavyStream = () => player.usingTranscode || isTorrent;
  const partyTarget = (st) => targetOf(st, serverNow());
  player.partyStartTimer = null;
  // Its film stands for the others only: they wait for somebody, or a start together is on its way.
  player.partyStands = false;
  // The party is over for this one: such a film goes on.
  const free = () => {
    clearTimeout(player.partyStartTimer);
    clearTimeout(player.partyLandTimer);
    tapJoin.classList.add("hidden");
    partyBuffering = false;
    if (player.partyStands && !document.hidden) video.play().catch(() => {});
    player.partyStands = false;
  };
  // The browser may refuse a play no one pressed (iPhones, mostly): a big
  // "Tap to join in" that starts the film where the party is.
  player.tapJoinPress = () => {
    tapJoin.classList.add("hidden");
    video.play().then(() => {
      const st = party.current && party.current.state;
      if (st && st.playing && Math.abs(effTime() - partyTarget(st)) > 0.3) seekTo(partyTarget(st), { party: true });
    }).catch(() => tapJoin.classList.remove("hidden"));
  };
  const partyPlay = () => {
    tapJoin.classList.add("hidden");
    const r = video.play();
    if (r && r.catch) r.catch((e) => { if (e && e.name === "NotAllowedError" && inParty()) tapJoin.classList.remove("hidden"); });
  };
  const showWaiting = (names) => {
    waitLine.textContent = waitingWords(names || [], myPartyName());
  };
  const applyPartyState = (st, announce) => {
    // nobody else is in it any more: the party is where this film is
    if (st.alone) return video.readyState ? sendPartyState(!video.paused, effTime(), "sync") : undefined;
    const heavy = heavyStream();
    // the host's periodic tick: nobody is moved by it unless far off (the
    // 20-minute look eases a smaller gap)
    if (st.kind === "sync" && !st.rejoined && st.playing === !video.paused) {
      if (Math.abs(effTime() - partyTarget(st)) <= (heavy ? SYNC.farOverHeavy : SYNC.farOver)) return;
    }
    clearTimeout(player.partyStartTimer);
    showWaiting(st.kind === "wait" ? st.waiting : null);
    if (st.kind === "wait" && partyBuffering) partyHeld = true;
    const lead = startsIn(st, serverNow());
    player.partyStands = st.kind === "wait" || (st.playing && lead > 0);
    if (st.playing && lead > 0) {
      // a start together: at the frame now, moving when the clock gets there
      player.partyEcho = Date.now() + lead + 1500;
      if (!video.paused) video.pause();
      if (Math.abs(effTime() - st.position) > (heavy ? 3 : 0.05)) seekTo(st.position, { party: true });
      player.partyStartTimer = setTimeout(() => { player.partyStands = false; partyPlay(); }, lead);
    } else {
      player.partyEcho = Date.now() + 1500;
      const target = partyTarget(st);
      // joining lands on the line; a pause (or a wait) lines everyone up on
      // the same frame (a seek on a paused direct file is cheap); a play
      // within a second is left alone (no visible jump for that)
      const tol = st.rejoined ? landTolerance(heavy)
        : st.kind === "sync" ? (heavy ? SYNC.farOverHeavy : SYNC.farOver)
        : heavy ? SYNC.alignOverHeavy : st.playing ? SYNC.alignOver : 0.05;
      // (a moving film lands a hair ahead: the seek itself takes a moment)
      if (Math.abs(effTime() - target) > tol) seekTo(target + (st.playing && !heavy ? SYNC.seekLead : 0), { party: true });
      // joining is "sync once": one more look when the landing has settled,
      // which also learns how long this device's seeks take
      if (st.rejoined && st.playing) landCheck(1);
      if (st.playing && video.paused) partyPlay();
      else if (!st.playing && !video.paused) video.pause();
    }
    if (st.kind === "resume" && st.gaveUp && st.gaveUp.length) player.note(`Going on without ${st.gaveUp.join(" and ")}. They will catch up`);
    if (announce && st.by && !st.self && ["play", "pause", "seek"].includes(st.kind)) {
      const target = st.position || 0;
      player.note(
        st.kind === "pause" ? `${st.by} paused` : st.kind === "play" ? `${st.by} pressed play` : `${st.by} jumped to ${fmtClock(target)}`);
    }
  };
  // Reactions: a face rises over the picture, with who sent it.
  const showReaction = ({ emoji, by }) => {
    const n = el("div", { class: "party-react-float", style: `left:${12 + Math.random() * 70}%` }, el("span", { class: "party-react-emoji" }, emoji), el("span", { class: "party-react-by" }, by || ""));
    reactLayer.append(n);
    setTimeout(() => n.remove(), 2600);
  };
  const shareInvite = async () => {
    const p = party.current;
    if (!p) return;
    const url = partyInviteUrl(p.code);
    const text = `Watch ${item.showTitle ? `${item.showTitle} S${item.season} E${item.episode}` : item.title || "a movie"} with me on Aurora. Code ${p.code}`;
    try {
      if (navigator.share && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
        await navigator.share({ title: "Watch together", text, url });
        return;
      }
    } catch (e) {
      if (e && e.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(`${text}: ${url}`);
      player.note("The link is copied. Paste it to your friends");
    } catch {
      player.note(`The code is ${p.code}`);
    }
  };
  const leave = (words, opts) => {
    leaveParty(opts);
    free();
    paintParty();
    player.closePanel();
    player.note(words);
  };
  const paintParty = () => {
    const p = party.current;
    partyBtn.classList.toggle("hidden", !p);
    showWaiting(p ? p.waiting : null);
    if (p) {
      partyCount.textContent = String(p.members.filter((m) => !m.away).length);
      partyBtn.setAttribute("aria-label", `Watching together, ${partyCount.textContent} here`);
    }
    if (player.panelOpen("together")) player.paintPanel();
  };
  // (left before the answer: the place is given back)
  const goOut = () => leaveParty({ handover: party.role === "host" && party.current.members.length > 1 });
  let making = null; // (pressed twice: the same party)
  const startParty = (to) => making || (making = (async () => {
    try {
      await createParty(partySnapshotOf(item), to);
      if (player.exited) return void goOut();
      track("feat", { f: "party_start" });
      // the party starts from where we are, in our state
      sendPartyState(!video.paused, effTime(), "sync");
      paintParty();
      return true;
    } catch (e) {
      player.note(`That didn't work. ${e.message}`);
      return false;
    } finally { making = null; }
  })());
  // The people one picks hear of it at once; it is nobody else's business.
  const askIn = () => askTogether(item, {
    here: party.current ? party.current.members.map((m) => m.profileId) : [],
    go: async (people) => {
      const to = people.map((p) => p.id);
      if (party.current) askMore(to);
      else if (!(await startParty(to))) return;
      player.closePanel(); // (back to the film: who comes in is said, and counted at the top)
      player.note(`${names(people.map((p) => p.name))} ${people.length > 1 ? "have" : "has"} been asked in`);
    },
  });
  const askButton = () => el("button", { type: "button", "data-ui": "player.party.ask", "data-key": "ask", class: "btn btn-primary focusable", onclick: askIn }, "Ask somebody in");
  const invitation = () => [
    heading("Watch together"),
    el("p", { class: "panel-said" }, "Everyone sees the same moment: play, pause and jumps are shared, and nobody is left behind while theirs loads."),
    askButton(),
    el("button", { type: "button", "data-ui": "player.party.start", "data-key": "start", class: "btn quiet focusable", onclick: () => startParty([]) }, "Start with a link"),
  ];
  const running = (p) => {
    const host = party.role === "host";
    const rest = p.members.filter((m) => m.id !== party.me);
    const next = rest.find((m) => !m.away) || rest[0];
    return [
      heading("Watching together"),
      el("ul", { class: "party-people" }, p.members.map((m) => el("li", { class: m.away ? "away" : "" },
        avatarOf(m),
        el("b", { dir: "auto" }, m.id === party.me ? "You" : m.name),
        el("small", {}, m.away ? "Coming back" : p.host && p.host.id === m.id ? "Started it" : "Here")))),
      askButton(),
      el("button", { type: "button", "data-ui": "player.party.share", "data-key": "share", class: "btn quiet focusable", onclick: shareInvite }, "Send the link"),
      el("p", { class: "party-code" }, "or the code ", el("b", { "aria-label": p.code.split("").join(" ") }, p.code)),
      rest.length ? el("div", { class: "party-reacts", role: "group", "aria-label": "Say something" }, REACTIONS.map((e) => el("button", { type: "button", "data-ui": "player.party.react", "data-key": e, class: "focusable", "aria-label": `Send ${e}`, onclick: () => sendPartyReaction(e) }, e))) : null,
      el("div", { class: "party-leave" },
        host && next ? el("button", { type: "button", "data-ui": "player.party.handover", "data-key": "handover", class: "btn quiet focusable", onclick: () => leave(`You left. ${next.name} has it now`, { handover: true }) }, "Leave it to them") : null,
        el("button", { type: "button", "data-ui": "player.party.end", "data-key": "leave", class: "btn quiet focusable", onclick: () => leave(host ? "It is over for everyone" : "You are on your own again") }, host ? (rest.length ? "End it for everyone" : "Stop") : "Leave")),
    ];
  };
  player.panels.together = {
    label: "Watch together",
    build: () => (party.current ? running(party.current) : invitation()),
  };
  player.unsubParty = [
    onPartyState((st) => { if (!party.aside) applyPartyState(st, true); }), // (out of sight nothing sets it going)
    onPartyUpdate(() => paintParty()),
    onPartyReact(showReaction),
    onPartyEnded(() => {
      paintParty();
      free();
    }),
    // The host moved to another title (Up next, mostly): follow it, party intact.
    onPartyItem(({ item: next, party: p, moved }) => {
      if (!next || (party.role === "host" && !moved) || String(next.id) === String(item.id)) return;
      if (party.aside) return void (follow = () => goAlong(next, p)); // (once it is looked at)
      goAlong(next, p);
    }),
  ];
  let follow = null;
  function goAlong(next, p) {
    if (String(next.id).startsWith("torrent|")) state.pendingItems[next.id] = next;
    player.keepParty = true;
    player.keepNativeFs(next.id);
    player.note(`${p && p.host ? p.host.name : "The host"} went on to ${next.showTitle ? `S${next.season} E${next.episode}` : next.title || "the next title"}`);
    goPlay(`#/play/${encodeURIComponent(next.id)}?party=${p ? p.code : partyCode}`);
  }
  // land where they are, once the video can seek
  const landWhenReady = (land) => (video.readyState >= 1 ? land() : video.addEventListener("loadedmetadata", land, { once: true }));
  const landing = (p) => ({ ...p.state, now: serverNow(), kind: p.waiting && p.waiting.length ? "wait" : "sync", waiting: p.waiting, rejoined: true });
  // Joining via #/play/<id>?party=CODE (the #/party/:code route lands here).
  if (partyCode && party.current && party.current.code === partyCode) {
    // already in it — the host rolled into the next episode, or a guest
    // followed; the role and the code carry over untouched
    paintParty();
    landWhenReady(() => { const p = party.current; if (p && p.state && p.state.playing && !party.aside) applyPartyState(landing(p), false); });
    backInParty(); // (followed after it was put away)
  } else if (partyCode) {
    const tryJoin = async () => {
      if (player.exited) return;
      try {
        const p = await joinParty(partyCode);
        if (player.exited) return goOut();
        paintParty();
        player.note(p.host && party.role !== "host" ? `You are watching with ${p.host.name}` : "You are watching together");
        landWhenReady(() => applyPartyState(landing(party.current || p), false));
      } catch (e) {
        player.note(`Joining didn't work. ${e.message}`);
      }
    };
    // the socket may still be connecting on a fresh page load
    if (state.ws && state.ws.readyState === WebSocket.OPEN) tryJoin();
    else setTimeout(tryJoin, 1200);
  }
  // The host's tick, every 3 s: where its film really is, the line late joiners land on. Only
  // from a picture that is really playing (a source being swapped reads 0:00 for a while), and
  // not while the party waits or a start together is pending. (Every second until it has begun.)
  let ticks = 0;
  player.partySync = setInterval(() => {
    if (!inParty() || player.keepParty || (party.current.state && party.current.state.playing && ++ticks % 3) || video.paused || party.role !== "host" || partyBuffering) return;
    if (video.seeking || video.readyState < 3 || player.pendingSeek != null) return;
    const st = party.current.state;
    // (a party that has not begun begins with it: made from the title's page, or on to the next episode)
    if (!st || party.aside || (party.current.waiting || []).length || startsIn(st, serverNow()) > 0) return;
    sendPartyState(true, effTime(), "sync");
  }, 1000);
  // Put away, a phone's browser stops the film by itself: this one stands aside until it is back.
  const stopped = () => {
    if (document.hidden && inParty() && party.current.state && party.current.state.playing && startsIn(party.current.state, serverNow()) === 0) sayAside(effTime());
  };
  const again = () => {
    if (!party.aside) return;
    const go = follow;
    follow = null;
    if (go) go();
    else backInParty();
  };
  const seen = () => { if (!document.hidden) again(); };
  video.addEventListener("pause", stopped);
  video.addEventListener("playing", again); // (set going again from the lock screen)
  document.addEventListener("visibilitychange", seen);
  player.unsubParty.push(() => { video.removeEventListener("pause", stopped); video.removeEventListener("playing", again); document.removeEventListener("visibilitychange", seen); });
  let partyLastFix = 0;
  let partyNextAlign = Date.now() + SYNC.alignEveryMs;
  player.partyLandTimer = null;
  function landCheck(round) {
    clearTimeout(player.partyLandTimer);
    player.partyLandTimer = setTimeout(() => {
      const st = inParty() && party.current.state;
      if (!st || !st.playing || video.paused || party.role === "host") return;
      if (video.seeking || video.readyState < 3) return round < 4 && landCheck(round + 1);
      const heavy = heavyStream();
      const drift = effTime() - partyTarget(st);
      if (Math.abs(drift) <= landTolerance(heavy) || round > 2) return;
      // behind by d after a seek that aimed a lead ahead: aim d further
      const lead = heavy ? 0 : Math.min(1.5, Math.max(0, SYNC.seekLead - drift));
      player.partyEcho = Date.now() + 1500;
      seekTo(partyTarget(st) + lead, { party: true });
      landCheck(round + 1);
    }, 2500);
  }
  let partyBuffering = false; // we told the party we are loading
  let partyHeld = false; // …and they waited for it
  let partyBufferSince = 0;
  let partyStall = 0;
  let partyLastT = -1;
  const bufferedList = () => {
    const out = [];
    try { for (let i = 0; i < video.buffered.length; i++) out.push([video.buffered.start(i), video.buffered.end(i)]); } catch {}
    return out;
  };
  player.partyDrift = setInterval(() => {
    if (!inParty() || !party.current.state) {
      partyBuffering = false;
      return;
    }
    const st = party.current.state;
    const now = Date.now();
    const t = effTime();
    // loading: back on our feet once there is enough ahead to play on
    if (partyBuffering) {
      const ahead = aheadOf(bufferedList(), video.currentTime || 0);
      if (readyToGo({ readyState: video.readyState, ahead, heavy: heavyStream(), ended: video.ended, waitedMs: now - partyBufferSince })) {
        partyBuffering = false;
        sendPartyBuffering(false, t);
        // (they have gone on without it meanwhile: to where they are now)
        if (partyHeld && st.playing) applyPartyState(landing(party.current), false);
      }
      return;
    }
    const moving = st.playing && startsIn(st, serverNow()) === 0;
    if (!moving || video.paused || Date.now() < player.partyEcho) {
      partyStall = 0;
      partyLastT = t;
      return;
    }
    // a film that should move and does not: two ticks without progress while
    // it has nothing to play is a stall — the party waits for us
    const stuck = Math.abs(t - partyLastT) < 0.05 && (video.readyState < 3 || video.seeking);
    partyLastT = t;
    partyStall = stuck ? partyStall + 1 : 0;
    if (partyStall >= SYNC.stallTicks) {
      partyStall = 0;
      partyBuffering = true;
      partyHeld = false;
      partyBufferSince = now;
      sendPartyBuffering(true, t);
      return;
    }
    // the host is the line: it is never moved by this
    if (party.role === "host" || video.seeking || video.readyState < 3) return;
    const heavy = heavyStream();
    const due = now >= partyNextAlign;
    if (due) partyNextAlign = now + SYNC.alignEveryMs;
    const d = decide(t - partyTarget(st), { heavy, sinceFixMs: now - partyLastFix, due });
    if (d.act === "seek") {
      partyLastFix = now;
      player.partyEcho = now + 4000; // let the jump land before looking again
      seekTo(partyTarget(st) + (heavy ? 0 : SYNC.seekLead), { party: true });
    }
  }, SYNC.tickMs);
};
