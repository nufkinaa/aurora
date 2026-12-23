// Which suggestion led Home last, per person, kept on this device: a visit opens on the one after it.
// Read beside Home's kept answer (homeSnapshot.ts), so Home's first drawing knows it.
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = (profileId: string) => `aurora.homeLed.${profileId}`;
const led = new Map<string, string>();

export const ledOf = (profileId: string): string | null => led.get(profileId) || null;
export const readLed = async (profileId: string): Promise<void> => {
  if (led.has(profileId)) return;
  const kept = await AsyncStorage.getItem(KEY(profileId)).catch(() => null);
  if (kept && !led.has(profileId)) led.set(profileId, kept);
};
export const keepLed = (profileId: string, key: string) => {
  if (!key || led.get(profileId) === key) return;
  led.set(profileId, key);
  AsyncStorage.setItem(KEY(profileId), key).catch(() => {});
};
