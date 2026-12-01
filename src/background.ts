/** Keeps the inventory fresh without ever being asked by the app: once at start, every 5 minutes, and when kicked (Access code changed). */

export const REFRESH_MS = 5 * 60_000;

export function createRefresher(refresh: () => Promise<void>, intervalMs = REFRESH_MS) {
  let wake: (() => void) | null = null;
  let kicked = false; // A kick that arrives while a refresh is running is not lost.
  return {
    /** Runs until `signal` aborts (plugin unload): then the timer is cleared and nothing is left behind. */
    async run(signal: AbortSignal): Promise<void> {
      while (!signal.aborted) {
        kicked = false;
        await refresh();
        if (signal.aborted) break;
        if (kicked) continue;
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            signal.removeEventListener("abort", done);
            wake = null;
            resolve();
          };
          const timer = setTimeout(done, intervalMs);
          signal.addEventListener("abort", done, { once: true });
          wake = done;
        });
      }
    },
    /** Refresh now instead of waiting for the timer. */
    kick(): void {
      kicked = true;
      wake?.();
    },
  };
}
