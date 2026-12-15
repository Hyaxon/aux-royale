import { DurableObject } from 'cloudflare:workers';
import { PROTOCOL_VERSION } from '@song-showdowns/shared';

/**
 * One Durable Object instance per lobby code. Holds authoritative game state and the
 * players' WebSockets. Uses the WebSocket Hibernation API so idle lobbies cost nothing.
 *
 * Skeleton for #3: echoes messages back. Real protocol arrives with #5/#6.
 */
export class Lobby extends DurableObject<Env> {
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION }));
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    ws.send(JSON.stringify({ type: 'echo', data: message }));
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    // 1005/1006/1015 are reserved "no status"/"abnormal" codes and may not be sent.
    const sendable = code === 1000 || (code >= 3000 && code <= 4999);
    try {
      ws.close(sendable ? code : 1000, sendable ? reason : undefined);
    } catch {
      // Socket already closed by the runtime: nothing to do.
    }
  }
}
