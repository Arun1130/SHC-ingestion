export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Spaces calls evenly: 5 req/s => one call every 200ms. */
export class RateLimiter {
    private nextSlot = 0;
    constructor(private readonly intervalMs: number) { }

    async wait(): Promise<void> {
        const now = Date.now();
        const at = Math.max(now, this.nextSlot);
        this.nextSlot = at + this.intervalMs;
        if (at > now) await sleep(at - now);
    }
}