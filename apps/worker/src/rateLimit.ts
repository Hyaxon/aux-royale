/** Per-IP limit using a Workers Rate Limiting binding. Requests without an IP aren't limited. */
export async function allowIp(limiter: RateLimit | undefined, request: Request): Promise<boolean> {
  const ip = request.headers.get('cf-connecting-ip');
  if (!limiter || !ip) return true;
  const { success } = await limiter.limit({ key: ip });
  return success;
}

export const tooManyRequests = () =>
  Response.json(
    { error: { code: 'rate_limited', message: 'Slow down a little and try again in a minute.' } },
    { status: 429, headers: { 'retry-after': '60' } },
  );

/**
 * Token bucket: up to `capacity` actions at once, refilling at `perSecond`.
 * Used per WebSocket so one client can't flood a lobby.
 */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly capacity: number,
    private readonly perSecond: number,
    now: number,
  ) {
    this.tokens = capacity;
    this.last = now;
  }

  take(now: number, cost = 1): boolean {
    this.tokens = Math.min(
      this.capacity,
      this.tokens + ((now - this.last) / 1000) * this.perSecond,
    );
    this.last = now;
    if (this.tokens < cost) return false;
    this.tokens -= cost;
    return true;
  }
}
