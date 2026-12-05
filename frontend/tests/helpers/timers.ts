/**
 * Fake timers and `Date`, but real animation frames: for specs that render
 * the routed app shell, where a frame loop keeps queuing itself and would
 * fail the leftover-timer check in `isolation.ts`.
 */
export const TIMERS_WITHOUT_FRAMES: Parameters<typeof vi.useFakeTimers>[0] = {
  toFake: [
    "setTimeout",
    "clearTimeout",
    "setInterval",
    "clearInterval",
    "Date",
  ],
};
