// Aurora has something to say about you: one line, chosen by the server (src/lib/remarks) by this
// device's clock, a new one every ten minutes at most. A child gets a child's words.
import {apiRequest} from './api';

/** Nothing: it has nothing to say. */
export const fetchRemark = async (profileId: string): Promise<string> => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  const r = await apiRequest<{text?: string} | null>(`/api/profiles/${encodeURIComponent(profileId)}/remark?tzo=${new Date().getTimezoneOffset()}&tz=${encodeURIComponent(zone)}`);
  return r?.text || '';
};
