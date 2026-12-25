import type { HangarApi } from '../shared/ipc.ts';

declare global {
  interface Window {
    /** Exposed by src/preload/preload.ts. */
    hangar: HangarApi;
  }
}
