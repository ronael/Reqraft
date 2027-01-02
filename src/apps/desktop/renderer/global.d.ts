import type { RequigamiBridge } from "@/apps/desktop/shared/ipc-contract.js";

declare global {
  interface Window {
    /** The only bridge to the main process, exposed by the preload. */
    requigami: RequigamiBridge;
  }
}

export {};
