/**
 * The tool calls of one process that wait for their launch, capped: a call
 * that finds the cap reached answers at once instead of waiting (ADR 0015).
 */
export class BlockedCalls {
  private waiting = 0;

  constructor(readonly max: number) {}

  /** How many calls wait now. */
  get size(): number {
    return this.waiting;
  }

  /** Counts a call in and says so, or says false when the cap is reached. */
  tryEnter(): boolean {
    if (this.waiting >= this.max) {
      return false;
    }
    this.waiting++;
    return true;
  }

  /** Counts out a call that `tryEnter` let in. */
  leave(): void {
    this.waiting = Math.max(0, this.waiting - 1);
  }
}
