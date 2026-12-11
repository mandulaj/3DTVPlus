// Data from the SAC route portal and Skitourenguru is theirs: no open licence, fetched live from
// their servers. It stays off until the person using the viewer switches it on in Settings.
import { KEYS, writeText } from './util/store';

let session = false; // used when browser storage is unavailable

export const unofficial = {
  get enabled(): boolean {
    try {
      return localStorage.getItem(KEYS.unofficial) === '1';
    } catch {
      return session;
    }
  },
  set enabled(on: boolean) {
    session = on;
    writeText(KEYS.unofficial, on ? '1' : null); // else this session only
  },
};
