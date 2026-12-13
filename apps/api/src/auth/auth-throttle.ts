interface WindowCounter {
  count: number;
  until: number;
}

// A single-process bound. The authenticated reverse proxy owns any deployment-wide limit.
export class AttemptWindow {
  private readonly counters = new Map<string, WindowCounter>();
  private sweepAfter = 0;

  constructor(
    private readonly maxAttempts: number,
    private readonly windowMs: number,
    private readonly maxKeys = 2_048,
  ) {}

  tryTake(key: string, now = Date.now()): boolean {
    if (now >= this.sweepAfter) {
      for (const [previousKey, counter] of this.counters) {
        if (counter.until <= now) this.counters.delete(previousKey);
      }
      this.sweepAfter = now + this.windowMs;
    }

    const counter = this.counters.get(key);
    if (counter && counter.until > now) {
      if (counter.count >= this.maxAttempts) return false;
      counter.count += 1;
      return true;
    }
    if (!counter && this.counters.size >= this.maxKeys) return false;
    this.counters.set(key, { count: 1, until: now + this.windowMs });
    return true;
  }
}
