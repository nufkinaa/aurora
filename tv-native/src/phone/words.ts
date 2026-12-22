// Small pure pieces of the phone's screens (tested in __tests__/logic/phone-links-update.test.ts):
// kept here so a test needs no screen, no navigation and no network.

/** "Mi TV Stick, Android": what the server knows of a device asking to sign in. PairTv.tsx */
export const askerName = (a: {device?: {device?: string | null; os?: string | null} | null} | null | undefined) =>
  a?.device ? [a.device.device, a.device.os].filter(x => x && x !== 'Other').join(', ') || 'A TV' : 'A TV';
