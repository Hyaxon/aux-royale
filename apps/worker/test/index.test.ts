import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

describe('worker routing', () => {
  it('serves /api/health', async () => {
    const res = await SELF.fetch('https://example.com/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, protocol: 1 });
  });

  it('404s unknown API routes as JSON', async () => {
    const res = await SELF.fetch('https://example.com/api/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });

  it('requires a WebSocket upgrade for lobby sockets', async () => {
    const res = await SELF.fetch('https://example.com/api/lobby/ABCD/ws');
    expect(res.status).toBe(426);
  });
});

describe('Lobby durable object', () => {
  it('accepts a WebSocket, says hello and echoes messages', async () => {
    const res = await SELF.fetch('https://example.com/api/lobby/abcd/ws', {
      headers: { Upgrade: 'websocket' },
    });
    expect(res.status).toBe(101);
    const ws = res.webSocket!;
    const received: unknown[] = [];
    const twoMessages = new Promise<void>((resolve) => {
      ws.addEventListener('message', (e) => {
        received.push(JSON.parse(e.data as string));
        if (received.length === 2) resolve();
      });
    });
    ws.accept();
    ws.send('ping');
    await twoMessages;
    expect(received).toEqual([
      { type: 'hello', protocol: 1 },
      { type: 'echo', data: 'ping' },
    ]);
    ws.close();
  });
});
