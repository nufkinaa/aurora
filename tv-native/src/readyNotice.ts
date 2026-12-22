
type ReadyJob = {
  status?: string;
  mine?: boolean;
  libraryId?: string | null;
  seenAt?: string | null;
  smart?: boolean;
  label?: string | null;
  title?: string | null;
  readyLine?: string | null;
  langLine?: string | null;
};

export const readyText = (job: ReadyJob | null | undefined, on: boolean): string | null => {
  if (!job || job.status !== 'done' || !job.mine || !job.libraryId || job.seenAt || job.smart) return null;
  const name = String(job.label || job.title || '').replace(/ — another version$/, '');
  const ready = job.readyLine || `“${name}” is ready to watch`;
  const lang = job.langLine || null;
  if (on !== false) return lang ? `${ready}. ${lang}` : ready;
  return lang ? `“${name}”: ${lang}` : null;
};
