// What an EMPTY Home says. In children mode nothing is starting: nothing here is rated for that age.
export function emptyHomeLine(kidsAge: number | null): {message: string; detail: string; kids: boolean} {
  if (kidsAge != null)
    return {
      kids: true,
      message: 'Nothing for this age here yet',
      detail: `Only titles rated ${kidsAge > 0 ? `for ages up to ${kidsAge}` : 'for all ages'} are shown, and there are none yet.`,
    };
  return {
    kids: false,
    message: 'Nothing to show yet',
    detail: 'Aurora may have just started. Give it a moment, or look in Movies and Shows.',
  };
}
