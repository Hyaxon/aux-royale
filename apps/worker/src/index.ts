import { PROTOCOL_VERSION } from '@song-showdowns/shared';

export { Lobby } from './lobby';

/** Lobby codes: 4-6 chars, case-insensitive, letters and digits. */
const LOBBY_WS_ROUTE = /^\/api\/lobby\/([A-Za-z0-9]{4,6})\/ws$/;

const json = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { 'content-type': 'application/json', ...init?.headers },
  });

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return json({ ok: true, protocol: PROTOCOL_VERSION });
    }

    const lobbyMatch = LOBBY_WS_ROUTE.exec(url.pathname);
    if (lobbyMatch) {
      const code = lobbyMatch[1]!.toUpperCase();
      const stub = env.LOBBY.get(env.LOBBY.idFromName(code));
      return stub.fetch(request);
    }

    if (url.pathname.startsWith('/api/')) {
      return json({ error: 'not_found' }, { status: 404 });
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
