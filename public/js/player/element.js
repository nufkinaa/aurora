// The film's <video>.
//
// An iPhone, an iPad and Safari let a film start with sound only inside a press, and the press on
// Play is over by the time its page is there and knows what to play: the film stood still and
// asked to be pressed again. The next episode, which nobody presses for, stood still as well.
// But WebKit remembers the press by ELEMENT, and for good: one whose load() ran inside a press
// may start later, by itself, with sound, in Low Power Mode and in full screen
// (HTMLMediaElement.cpp, removeBehaviorRestrictionsAfterFirstUserGesture). So a press anywhere
// makes a few empty ones ready, and every film takes one. They hold nothing until then.

// Apple's browser engine: every browser on an iPhone and an iPad, and Safari on a Mac. (Not by the
// word "Safari": Aurora opened from the Home Screen does not carry it, and an iPad says Macintosh.)
export const appleWebKit = (ua = (typeof navigator !== "undefined" && navigator.userAgent) || "") =>
  /iPhone|iPad|iPod/.test(ua) || (/AppleWebKit/.test(ua) && !/Chrome|Chromium|Android/.test(ua));

const READY = 24; // as many short episodes as fit before "Still watching?" (next.js)
const ready = [];

const make = () => {
  const video = document.createElement("video");
  video.autoplay = true;
  video.preload = "auto";
  video.playsInline = true;
  video.setAttribute("autoplay", "");
  video.setAttribute("playsinline", "");
  // lets Safari hand the film to an Apple TV / AirPlay speaker (see airBtn)
  video.setAttribute("x-webkit-airplay", "allow");
  return video;
};

if (typeof window !== "undefined" && appleWebKit()) {
  window.addEventListener("click", (e) => {
    if (!e.isTrusted) return;
    while (ready.length < READY) {
      const video = make();
      video.load();
      ready.push(video);
    }
  }, true);
}

export const filmElement = () => ready.pop() || make();
