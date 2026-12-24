// A page that says "Today", left open over the night: seen again on another day it is drawn anew. What it
// shows is asked for first (`ask`, whose answer api.js keeps for a minute): with no server in reach yet
// the old page stays, and the socket's next welcome asks once more.
import { navigate, untilLeave } from "./router.js";
import { onMessage } from "./ws.js";

export const eachDayAnew = (ask) => {
  const here = location.hash;
  const day = new Date().toDateString();
  let done = false;
  const look = () => {
    if (document.hidden || new Date().toDateString() === day) return;
    ask().then(() => {
      if (done || document.querySelector(".ui-overlay")) return;
      done = true;
      navigate(here);
    }).catch(() => {});
  };
  document.addEventListener("visibilitychange", look);
  const quiet = onMessage("welcome", look);
  untilLeave(() => {
    done = true;
    document.removeEventListener("visibilitychange", look);
    quiet();
  });
};
