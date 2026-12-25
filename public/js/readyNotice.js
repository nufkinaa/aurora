// What is said when a download a person asked for lands. The TV and the phone say the same
// (tv-native/src/readyNotice.ts; test/ui/ready-notice.test.js and the TV's own hold the two together). The sentences
// come from the server (publicJob readyLine / langLine). `on`: "Tell me when it's ready"
// (prefs.readyNotice). What the language check found is said either way.
export const readyText = (job, on) => {
  if (!job || job.status !== "done" || !job.mine || !job.libraryId || job.seenAt || job.smart) return null;
  const name = String(job.label || job.title || "").replace(/ — another version$/, "");
  const ready = job.readyLine || `“${name}” is ready to watch`;
  const lang = job.langLine || null;
  if (on !== false) return lang ? `${ready}. ${lang}` : ready;
  return lang ? `“${name}”: ${lang}` : null;
};
