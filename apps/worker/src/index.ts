import { normalizeLobbyCode, PROTOCOL_VERSION } from '@aux-royale/shared';
import { generateLobbyCode } from './codes';
import { handlePage } from './linkPreview';
import { handlePlaylist } from './music/playlistRoute';
import { handlePreview } from './music/previewRoute';
import { handleSearch, handleTrack } from './music/trackRoutes';
import { allowIp, tooManyRequests } from './rateLimit';

export { Lobby } from './lobby';

const GET_ROUTES: Record<
  string,
  (request: Request, env: Env, ctx: ExecutionContext) => Promise<Response>
> = {
  '/api/playlist': handlePlaylist,
  '/api/preview': handlePreview,
  '/api/spotify/search': handleSearch,
  '/api/spotify/track': handleTrack,
};

const LOBBY_WS_ROUTE = /^\/api\/lobby\/([^/]+)\/ws$/;
const MAX_CODE_ATTEMPTS = 8;

const json = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { 'content-type': 'application/json', ...init?.headers },
  });

const lobbyStub = (env: Env, code: string) => env.LOBBY.get(env.LOBBY.idFromName(code));

async function createLobby(env: Env): Promise<Response> {
  for (let i = 0; i < MAX_CODE_ATTEMPTS; i++) {
    const code = generateLobbyCode();
    const hostClaim = await lobbyStub(env, code).initialize(code);
    if (hostClaim) return json({ code, hostClaim }, { status: 201 });
  }
  return json({ error: 'no_code_available' }, { status: 503 });
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return json({ ok: true, protocol: PROTOCOL_VERSION });
    }

    const getRoute = GET_ROUTES[url.pathname];
    if (getRoute) {
      if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, { status: 405 });
      if (!(await allowIp(env.MUSIC_LIMITER, request))) return tooManyRequests();
      return getRoute(request, env, ctx);
    }

    if (url.pathname === '/api/lobby') {
      if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, { status: 405 });
      if (!(await allowIp(env.CREATE_LIMITER, request))) return tooManyRequests();
      return createLobby(env);
    }

    const lobbyMatch = LOBBY_WS_ROUTE.exec(url.pathname);
    if (lobbyMatch) {
      const code = normalizeLobbyCode(lobbyMatch[1]!);
      if (!code) return json({ error: 'invalid_code' }, { status: 400 });
      return lobbyStub(env, code).fetch(request);
    }

    if (url.pathname.startsWith('/api/')) {
      return json({ error: 'not_found' }, { status: 404 });
    }

    return handlePage(request, env);
  },
} satisfies ExportedHandler<Env>;
