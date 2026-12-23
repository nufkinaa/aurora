// What a clock on somebody's wall shows: this machine's, or the one of an IANA zone. The server may
// stand in another zone than the people watching.
"use strict";

const hereOff = (ms) => -new Date(ms).getTimezoneOffset() * 60000; // (ms east of UTC)

const zoneOff = (tz) => {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
  return (ms) => {
    const at = {};
    for (const p of f.formatToParts(ms)) at[p.type] = Number(p.value);
    return Date.UTC(at.year, at.month - 1, at.day, at.hour, at.minute, at.second) - Math.floor(ms / 1000) * 1000;
  };
};

// → (ms) => a Date to be read with the getUTC… ones: they say what that wall shows. A zone nobody
// knows is this machine's (or what `orElse` says, ms east of UTC). (Asking Intl costs microseconds, so once a day of the calendar: only on a
// day the clocks change is it asked for each moment.)
const wallOf = (tz, orElse = hereOff) => {
  let offAt = null;
  try { if (tz) offAt = zoneOff(String(tz)); } catch {}
  if (!offAt) return (ms) => new Date(ms + orElse(ms));
  const DAY = 86400000;
  const days = new Map(); // day (UTC) -> its offset, or null: it changes in it
  return (ms) => {
    const day = Math.floor(ms / DAY);
    if (!days.has(day)) {
      const off = offAt(day * DAY);
      days.set(day, off === offAt((day + 1) * DAY) ? off : null);
    }
    const off = days.get(day);
    return new Date(ms + (off === null ? offAt(ms) : off));
  };
};

module.exports = { wallOf };
