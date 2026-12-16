// Fixed-window limit for the publish endpoint: one window per process, since there
// is a single publisher. Every request counts, including rejected ones.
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
}
