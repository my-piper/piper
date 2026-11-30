import { Check } from "./probes";

/** How many intervals a periodic task may miss before it counts as stuck. */
export const MISSED_TICKS = 3;

type Task = { interval: number; last: number };

/**
 * Remembers when each periodic task last finished, for liveness: a task that
 * has not finished for MISSED_TICKS intervals is stuck.
 */
export class Ticks {
  private tasks = new Map<string, Task>();

  constructor(private now: () => number = Date.now) {}

  register(name: string, interval: number) {
    this.tasks.set(name, { interval, last: this.now() });
  }

  tick(name: string) {
    const task = this.tasks.get(name);
    if (task) {
      task.last = this.now();
    }
  }

  readonly check: Check = {
    name: "ticks",
    run: async () => {
      const now = this.now();
      const stuck = [...this.tasks]
        .filter(
          ([, { interval, last }]) => now - last > interval * MISSED_TICKS
        )
        .map(([name]) => name);
      if (stuck.length > 0) {
        throw new Error(`Stuck tasks: ${stuck.join(", ")}`);
      }
    },
  };
}
