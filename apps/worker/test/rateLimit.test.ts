import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { TokenBucket } from '../src/rateLimit';

describe('TokenBucket', () => {
  it('allows a burst, then refills over time', () => {
    const b = new TokenBucket(3, 1, 0);
    expect([b.take(0), b.take(0), b.take(0), b.take(0)]).toEqual([true, true, true, false]);
    expect(b.take(500)).toBe(false);
    expect(b.take(1000)).toBe(true);
    expect(b.take(60_000)).toBe(true); // never above capacity…
    expect([b.take(60_000), b.take(60_000), b.take(60_000)]).toEqual([true, true, false]);
  });
});

describe('per-IP limits', () => {
  const create = (ip: string) =>
    SELF.fetch('https://example.com/api/lobby', {
      method: 'POST',
      headers: { 'cf-connecting-ip': ip },
    });

  it('stops one address creating lobbies in a loop, without affecting others', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await create('203.0.113.7')).status);
    expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
    const limited = await create('203.0.113.7');
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ error: { code: 'rate_limited' } });
    expect((await create('203.0.113.8')).status).toBe(201);
  });
});
