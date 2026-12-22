// What an empty Home says. Pure.
export function emptyHomeLine(kidsAge: number | null): {message: string; detail: string; kids: boolean} {
  if (kidsAge != null)
    return {
      kids: true,
      message: 'Nothing for this age here yet.',
      detail: `This profile shows titles rated ${kidsAge > 0 ? `for ages up to ${kidsAge}` : 'for all ages'} — none are in the library yet.`,
    };
  return {
    kids: false,
    message: 'Nothing to show yet.',
    detail: 'The server answered but had no titles for this profile — it may still be warming up after a restart.',
  };
}
