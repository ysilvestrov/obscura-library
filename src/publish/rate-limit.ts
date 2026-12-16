// Fixed-window counter for the publish endpoint, one per process (a single
// publisher). The routes keep two: failed token checks, and authenticated requests.
export class RateLimit {
  private windowStart = Number.NEGATIVE_INFINITY;
  private count = 0;

  constructor(
    readonly limit = 10,
    readonly windowMs = 60_000,
    private readonly now: () => Date,
  ) {}

  hit(): boolean {
    const t = this.now().getTime();
    if (t - this.windowStart >= this.windowMs) {
      this.windowStart = t;
      this.count = 0;
    }
    this.count += 1;
    return this.count <= this.limit;
  }

  /** Whole seconds until the current window resets, at least 1 (for `Retry-After`). */
  retryAfterSeconds(): number {
    const left = this.windowStart + this.windowMs - this.now().getTime();
    return Math.max(1, Math.ceil(left / 1000));
  }
}
